/**
 * @module
 * File leases: how several dev loop threads can work at once without two of them writing the same
 * file (ADR-0640). A thread asks for a file's lease the first time its agent writes it, holds the
 * lease until its run ends, and a thread that asks for a file another thread holds waits for it, in
 * order. Two threads that would wait for each other are caught when the second asks: it is refused
 * at once, not left to wait.
 *
 * The loop owns the table and is its only writer. The agent's guard hook runs in another process with
 * read access only, so the loop mirrors the table to one small file the hook reads: the hook lets a
 * write through when its thread holds the file, waits while the thread is queued, and blocks the call
 * when the request was refused. Nothing here reads or stores text from the owner or the repository
 * beyond file names.
 *
 * ```mermaid
 * flowchart LR
 *   Stream[Agent stream: an edit names a file] --> Table[LeaseTable in the loop]
 *   Table -->|mirror| File[(leases.json)]
 *   Hook[Guard hook, read only] -->|polls| File
 *   Hook -->|held: allow, queued: wait, refused: block| Agent
 *   Run[Run ends, crashes or stops] -->|releaseAll| Table
 * ```
 */
import { checkJson, type Infer, list, literal, object, oneOf, text } from "@notorious/validation";
import { relative, resolve } from "@std/path";
import { isSafePath } from "./snapshot.ts";

/**
 * The most files one thread may hold, and the most the whole table may hold, so a runaway agent
 * cannot fill the table or the file the hook reads.
 */
export const LEASE_LIMITS = {
  perThread: 200,
  total: 1_000,
  /**
   * The longest key a lease may have: the longest the lease file's schema reads, so one long name
   * can never make the whole file unreadable for every thread.
   */
  key: 1_000,
  /**
   * The most refused requests the table remembers; the oldest is forgotten first, below the lease
   * file's own limit of 2,000.
   */
  refused: 1_000,
} as const;

/**
 * How a request for a lease ended.
 */
export type LeaseAnswer = "granted" | "waiting" | "refused";

/**
 * Why a request was refused.
 */
export type RefusalReason = "cycle" | "limit";

/**
 * A path the agent's edit tool named, as the snapshot names files: relative to the repository, with
 * forward slashes. A path outside the repository comes out with `..` and no lease can name it.
 */
export function repositoryPath(root: string, file: string): string {
  return relative(resolve(root), resolve(root, file)).replaceAll("\\", "/");
}

/**
 * The key a file's lease goes by: its repository path with forward slashes, lower case (Windows
 * and macOS read file names without case), and no dots or spaces at the end of a name (Windows drops
 * them, so `a.ts.` is `a.ts`). Null for a path no lease can name: absolute, outside the repository,
 * empty, longer than the lease file reads, with control characters, a colon (a stream or an
 * address) or an 8.3 short name (`PROGRA~1`), which Windows reads as a longer name.
 */
export function leaseKey(path: string): string | null {
  const plain = path.replaceAll("\\", "/");
  if (!isSafePath(plain) || hasControlCharacter(plain) || plain.includes(":")) return null;
  const parts = plain.split("/").map((part) => part.replace(/[. ]+$/, "").toLowerCase());
  if (parts.some((part) => part === "" || /^[^.]{1,8}~\d/.test(part))) return null;
  const key = parts.join("/");
  return key.length <= LEASE_LIMITS.key ? key : null;
}

/**
 * True when `text` holds a control character (a code below 32, or 127).
 */
function hasControlCharacter(text: string): boolean {
  return [...text].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 32 || code === 127;
  });
}

/**
 * What the loop tells a thread after a lease changes hands: who now holds which file.
 */
export interface Grant {
  readonly thread: string;
  readonly key: string;
}

/**
 * What a release changed: the leases that changed hands and the requests that were refused because
 * they would now close a loop of waits.
 */
export interface Release {
  readonly granted: Grant[];
  readonly refused: Grant[];
}

/**
 * The table of leases the loop keeps.
 */
export class LeaseTable {
  readonly #holders = new Map<string, string>();
  readonly #waiters = new Map<string, string[]>();
  readonly #refused = new Map<string, RefusalReason>();

  /**
   * Asks for the lease on `key` for `thread`. A free file is granted, a file the thread holds is
   * granted again, and a file another thread holds queues the thread, unless the two would then wait
   * for each other (the request is refused) or the table is full (refused too).
   */
  request(thread: string, key: string): LeaseAnswer {
    const holder = this.#holders.get(key);
    if (holder === thread) return "granted";
    if (this.#refused.has(refusalKey(thread, key))) return "refused";
    if (holder === undefined) {
      if (this.#heldBy(thread).length >= LEASE_LIMITS.perThread) {
        return this.#refuse(thread, key, "limit");
      }
      if (this.#holders.size >= LEASE_LIMITS.total) return this.#refuse(thread, key, "limit");
      this.#holders.set(key, thread);
      return "granted";
    }
    if (this.#waitsFor(holder).has(thread) || holder === thread) {
      return this.#refuse(thread, key, "cycle");
    }
    const queue = this.#waiters.get(key) ?? [];
    if (!queue.includes(thread)) queue.push(thread);
    this.#waiters.set(key, queue);
    return "waiting";
  }

  /**
   * Ends everything `thread` holds or waits for: its files go to the next thread queued for each,
   * and it leaves every queue. A request that would now close a loop of waits (a file changed hands
   * to a thread that waits for a file one of its own waiters holds) is refused at once, as it is
   * when it is first asked. Answers the leases that changed hands and the requests refused, so the
   * loop can tell the threads.
   */
  releaseAll(thread: string): Release {
    const granted: Grant[] = [];
    for (const [key, queue] of this.#waiters) {
      const kept = queue.filter((waiting) => waiting !== thread);
      if (kept.length === 0) this.#waiters.delete(key);
      else this.#waiters.set(key, kept);
    }
    for (const [key, holder] of [...this.#holders]) {
      if (holder !== thread) continue;
      const next = this.#waiters.get(key)?.shift();
      if (next === undefined) {
        this.#holders.delete(key);
        this.#waiters.delete(key);
      } else {
        this.#holders.set(key, next);
        granted.push({ thread: next, key });
      }
    }
    for (const entry of [...this.#refused.keys()]) {
      if (entry.startsWith(`${thread}\n`)) this.#refused.delete(entry);
    }
    return { granted, refused: this.#breakLoops() };
  }

  /**
   * Every request that waits now: the thread, the file and the thread that holds it.
   */
  waiting(): Array<{ thread: string; key: string; holder: string }> {
    const edges: Array<{ thread: string; key: string; holder: string }> = [];
    for (const [key, queue] of this.#waiters) {
      const holder = this.#holders.get(key);
      if (holder === undefined) continue;
      for (const thread of queue) edges.push({ thread, key, holder });
    }
    return edges;
  }

  /**
   * The thread holding `key`, or undefined.
   */
  holderOf(key: string): string | undefined {
    return this.#holders.get(key);
  }

  /**
   * How many files are held.
   */
  get size(): number {
    return this.#holders.size;
  }

  /**
   * The table as the file the hook reads.
   */
  toFile(): LeaseFile {
    return {
      version: 1,
      leases: [...this.#holders].map(([key, holder]) => ({
        key,
        holder,
        waiting: [...(this.#waiters.get(key) ?? [])],
      })),
      refused: [...this.#refused].map(([entry, reason]) => {
        const [thread = "", key = ""] = entry.split("\n");
        return { thread, key, reason };
      }),
    };
  }

  #heldBy(thread: string): string[] {
    return [...this.#holders].filter(([, holder]) => holder === thread).map(([key]) => key);
  }

  /**
   * Every thread `thread` is waiting for, through the threads they wait for in turn.
   */
  #waitsFor(thread: string): Set<string> {
    const reached = new Set<string>();
    const pending = [thread];
    while (pending.length > 0) {
      const current = pending.pop() ?? "";
      for (const [key, queue] of this.#waiters) {
        const holder = this.#holders.get(key);
        if (holder === undefined || !queue.includes(current) || reached.has(holder)) continue;
        reached.add(holder);
        pending.push(holder);
      }
    }
    return reached;
  }

  /**
   * Refuses every waiting request that closes a loop of waits: a thread that waits for a holder that
   * waits, through others, for that thread. Repeats until no loop is left, because refusing one
   * request can leave another standing in a loop of its own.
   */
  #breakLoops(): Grant[] {
    const refused: Grant[] = [];
    for (let again = true; again;) {
      again = false;
      for (const { thread, key, holder } of this.waiting()) {
        if (!this.#waitsFor(holder).has(thread)) continue;
        const rest = (this.#waiters.get(key) ?? []).filter((waiting) => waiting !== thread);
        if (rest.length === 0) this.#waiters.delete(key);
        else this.#waiters.set(key, rest);
        this.#refuse(thread, key, "cycle");
        refused.push({ thread, key });
        again = true;
        break;
      }
    }
    return refused;
  }

  #refuse(thread: string, key: string, reason: RefusalReason): "refused" {
    this.#refused.delete(refusalKey(thread, key));
    this.#refused.set(refusalKey(thread, key), reason);
    // The table remembers a bounded number of refusals; the oldest is forgotten first.
    while (this.#refused.size > LEASE_LIMITS.refused) {
      const oldest = this.#refused.keys().next().value;
      if (oldest === undefined) break;
      this.#refused.delete(oldest);
    }
    return "refused";
  }
}

function refusalKey(thread: string, key: string): string {
  return `${thread}\n${key}`;
}

const REFUSALS = ["cycle", "limit"] as const;

/**
 * The file the loop writes and the hook reads: one entry for each file held, with who waits, and
 * each request that was refused. Entries are a list, never an object keyed by file name, so no
 * file name (`__proto__`, say) can mean anything but a file.
 */
export const leaseFileSchema = object({
  version: literal(1),
  leases: list(
    object({
      key: text({ max: 1_000 }),
      holder: text({ max: 100 }),
      waiting: list(text({ max: 100 }), { max: 100 }),
    }),
    { max: LEASE_LIMITS.total },
  ),
  refused: list(
    object({
      thread: text({ max: 100 }),
      key: text({ max: 1_000 }),
      reason: oneOf(REFUSALS),
    }),
    { max: 2_000 },
  ),
});

/**
 * What the loop writes for the hook.
 */
export type LeaseFile = Infer<typeof leaseFileSchema>;

/**
 * Reads the lease file's text; null when it is not a lease file (missing, cut off, hostile).
 */
export function readLeaseFile(content: string): LeaseFile | null {
  const read = checkJson(leaseFileSchema, content, "lease file");
  return read.ok ? read.value : null;
}

/**
 * What the hook does for `thread` writing `key`: let the call through, wait, or block it with a
 * reason in plain words.
 */
export type LeaseVerdict =
  | { readonly kind: "allow" }
  | { readonly kind: "wait"; readonly holder: string | null }
  | { readonly kind: "block"; readonly reason: string };

/**
 * The hook's verdict from the lease file: allowed when the thread holds the file, blocked when its
 * request was refused, and a wait otherwise (the loop has not seen the edit yet, or the thread is
 * queued behind the holder).
 */
export function verdictFor(file: LeaseFile, thread: string, key: string): LeaseVerdict {
  const entry = file.leases.find((lease) => lease.key === key);
  if (entry?.holder === thread) return { kind: "allow" };
  const refused = file.refused.find((item) => item.thread === thread && item.key === key);
  if (refused !== undefined) {
    return {
      kind: "block",
      reason: refused.reason === "cycle"
        ? "another thread is waiting for a file this thread holds, and this thread needs a file that thread holds, so both would wait for each other; finish with the files already edited"
        : "this thread already holds as many files as one thread may",
    };
  }
  return { kind: "wait", holder: entry?.holder ?? null };
}
