/**
 * @module
 * One warm Claude Code session for each thread of the dev feedback panel (ADR-0638). Starting
 * `claude` costs about three seconds before its first step; a follow-up, a repair after a failed check
 * and a second message on a thread all used to pay that again. A warm session keeps one
 * `claude -p --input-format stream-json` process alive for the thread, sends each turn as one line
 * on its stdin and reads its stdout up to the turn's `result` line.
 *
 * Rules the pool keeps, each with a test:
 * - A session belongs to one thread and never sees another thread's words (one process each).
 * - A session that dies, on its own or mid-turn, is dropped and the turn is run again once on a
 *   fresh session with the whole prompt, and the thread is told. The owner never waits on a dead
 *   process.
 * - Nothing leaks: a session ends when it has been idle for ten minutes, when its thread is closed
 *   (a Stop, an Undo, a failed turn) and when the loop ends, and a process that is gone is forgotten.
 * - The owner's own login, the guard settings and the allowlisted environment are exactly those of a
 *   cold run: the pool only changes how long the process lives.
 *
 * ```mermaid
 * flowchart LR
 *   Loop[Agent loop] -->|turn for thread A| Pool[WarmSessionPool]
 *   Pool --> A[claude for A, warm]
 *   Pool --> B[claude for B, warm]
 *   A -->|result line| Pool
 *   Pool -->|idle 10 min, close, loop end| Gone[Process ended]
 *   A -.->|dies| Pool -->|fresh session, whole prompt| A2[claude for A, new]
 * ```
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import { readStreamLine } from "./claudeStream.ts";

/**
 * How long a session may sit without a turn before it is ended: ten minutes.
 */
export const SESSION_IDLE_MS = 600_000;

/**
 * The most warm sessions kept at once, so a long day of threads cannot pile up processes. The least
 * recently used one is ended to make room.
 */
export const MAX_WARM_SESSIONS = 6;

/**
 * What the agent is told when its session was replaced mid-thread, ahead of the whole prompt.
 */
export const RECOVERY_NOTICE = [
  "Your earlier session on this thread ended unexpectedly, so this is a fresh one.",
  "Files may already hold part of the change you were making: read them before you edit, and do not",
  "repeat an edit that is already there.",
].join(" ");

/**
 * What the owner reads in the thread when a session was replaced.
 */
export const RECOVERY_WORDS =
  "My working session ended unexpectedly, so I started a new one and went on from your files as they are now.";

/**
 * The words of a Claude Code stream-json input line that carries one user turn.
 */
export function userTurnLine(text: string): string {
  return JSON.stringify({
    type: "user",
    message: { role: "user", content: [{ type: "text", text }] },
  });
}

/**
 * A running `claude` session, as the pool sees it. The real one wraps a child process; tests give a
 * stand-in.
 */
export interface SessionProcess {
  /**
   * Writes one line to the session's stdin. Rejects when the session is gone.
   */
  send(line: string): Promise<void>;
  /**
   * The next line of the session's stdout, or null when the stream has ended.
   */
  nextLine(): Promise<string | null>;
  /**
   * Ends the session now. Safe to call more than once.
   */
  kill(): void;
  /**
   * Resolves when the session has ended, however it ended. Never rejects.
   */
  readonly ended: Promise<void>;
}

/**
 * What a session needs to start: where it works and which settings guard it.
 */
export interface SessionConfig {
  readonly root: string;
  readonly settingsPath?: string | undefined;
}

/**
 * Starts one session.
 */
export type SessionSpawner = (config: SessionConfig) => SessionProcess;

/**
 * How one turn went.
 */
type Outcome = "ok" | "failed" | "died" | "aborted";

/**
 * What the pool is given.
 */
export interface WarmSessionPoolOptions {
  readonly spawn: SessionSpawner;
  readonly idleMs?: number | undefined;
  readonly maxSessions?: number | undefined;
  /**
   * Called when a thread's session was replaced after it died, so the thread can say so.
   */
  readonly onRecovered?: ((threadId: string) => void) | undefined;
}

/**
 * One live session and what the pool keeps beside it.
 */
interface Entry {
  readonly process: SessionProcess;
  turns: number;
  alive: boolean;
  idle: ReturnType<typeof setTimeout> | undefined;
  lastUsed: number;
}

/**
 * The warm sessions of the dev loop, one for each thread.
 */
export class WarmSessionPool {
  readonly #options: WarmSessionPoolOptions;
  readonly #entries = new Map<string, Entry>();
  readonly #queues = new Map<string, Promise<unknown>>();
  #closed = false;

  constructor(options: WarmSessionPoolOptions) {
    this.#options = options;
  }

  /**
   * How many sessions are alive now.
   */
  get size(): number {
    return this.#entries.size;
  }

  /**
   * True when the thread has a live session that has finished at least one turn, so a short
   * follow-up prompt is enough for it.
   */
  isWarm(threadId: string): boolean {
    const entry = this.#entries.get(threadId);
    return entry !== undefined && entry.alive && entry.turns > 0;
  }

  /**
   * Runs one turn of a thread: `prompt` on its warm session when it has one, else `fullPrompt` on a
   * new session. Every output line goes to `onLine`. Answers whether the turn ended well. Turns of
   * one thread run one after the other.
   */
  run(
    threadId: string,
    turn: { readonly prompt: string; readonly fullPrompt: string },
    config: SessionConfig,
    onLine: (line: string) => void,
    signal: AbortSignal,
  ): Promise<boolean> {
    const before = this.#queues.get(threadId) ?? Promise.resolve();
    const mine = before.then(() => this.#turn(threadId, turn, config, onLine, signal));
    this.#queues.set(threadId, mine);
    return mine;
  }

  /**
   * The threads that have a session now.
   */
  threads(): string[] {
    return [...this.#entries.keys()];
  }

  /**
   * Ends the thread's session, if it has one: for a thread the owner stopped, undid or closed.
   */
  close(threadId: string): void {
    const entry = this.#entries.get(threadId);
    if (entry === undefined) return;
    this.#forget(threadId, entry);
    entry.process.kill();
  }

  /**
   * Ends every session and refuses new ones: for the end of the loop.
   */
  closeAll(): void {
    this.#closed = true;
    for (const threadId of [...this.#entries.keys()]) this.close(threadId);
  }

  async #turn(
    threadId: string,
    turn: { readonly prompt: string; readonly fullPrompt: string },
    config: SessionConfig,
    onLine: (line: string) => void,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (this.#closed || signal.aborted) return false;
    const existing = this.#entries.get(threadId);
    const warm = existing !== undefined && existing.alive && existing.turns > 0;
    const entry = existing !== undefined && existing.alive
      ? existing
      : this.#start(threadId, config);
    let outcome = await this.#play(entry, warm ? turn.prompt : turn.fullPrompt, onLine, signal);
    if (outcome === "died" && warm && !signal.aborted && !this.#closed) {
      // A session that had worked died: say so, and run the turn again on a fresh one.
      this.#drop(threadId, entry);
      this.#options.onRecovered?.(threadId);
      const fresh = this.#start(threadId, config);
      outcome = await this.#play(fresh, `${RECOVERY_NOTICE}\n\n${turn.fullPrompt}`, onLine, signal);
      return this.#settle(threadId, fresh, outcome);
    }
    return this.#settle(threadId, entry, outcome);
  }

  /**
   * Keeps the session only after a turn that ended well; any other end closes it, so the next turn
   * starts clean. Answers whether the turn was a success.
   */
  #settle(threadId: string, entry: Entry, outcome: Outcome): boolean {
    if (outcome === "ok" && entry.alive && !this.#closed) {
      entry.turns++;
      this.#armIdle(threadId, entry);
    } else {
      this.#drop(threadId, entry);
    }
    return outcome === "ok";
  }

  #start(threadId: string, config: SessionConfig): Entry {
    this.#makeRoom(threadId);
    const process = this.#options.spawn(config);
    const entry: Entry = { process, turns: 0, alive: true, idle: undefined, lastUsed: Date.now() };
    this.#entries.set(threadId, entry);
    // However the process ends, it is forgotten: no entry outlives its process.
    void process.ended.then(() => this.#forget(threadId, entry));
    return entry;
  }

  /**
   * Ends the least recently used session when the pool is full, never the thread being started.
   */
  #makeRoom(threadId: string): void {
    const limit = this.#options.maxSessions ?? MAX_WARM_SESSIONS;
    while (this.#entries.size >= limit) {
      let oldest: [string, Entry] | undefined;
      for (const candidate of this.#entries) {
        if (candidate[0] === threadId) continue;
        if (oldest === undefined || candidate[1].lastUsed < oldest[1].lastUsed) oldest = candidate;
      }
      if (oldest === undefined) return;
      this.close(oldest[0]);
    }
  }

  /**
   * Sends one turn and reads the session's output up to its `result` line.
   */
  async #play(
    entry: Entry,
    prompt: string,
    onLine: (line: string) => void,
    signal: AbortSignal,
  ): Promise<Outcome> {
    clearTimeout(entry.idle);
    entry.lastUsed = Date.now();
    const stop = () => entry.process.kill();
    signal.addEventListener("abort", stop, { once: true });
    try {
      await entry.process.send(userTurnLine(prompt));
      for (;;) {
        const line = await entry.process.nextLine();
        if (line === null) return signal.aborted ? "aborted" : "died";
        onLine(line);
        const meaning = readStreamLine(line);
        if (meaning.kind === "done") return meaning.ok ? "ok" : "failed";
      }
    } catch (error) {
      // A session that cannot be written to or read is a dead session; the turn decides what next.
      return loggedFallback(error, signal.aborted ? "aborted" : "died", "process");
    } finally {
      signal.removeEventListener("abort", stop);
      entry.lastUsed = Date.now();
    }
  }

  #armIdle(threadId: string, entry: Entry): void {
    clearTimeout(entry.idle);
    entry.idle = setTimeout(() => this.close(threadId), this.#options.idleMs ?? SESSION_IDLE_MS);
    // The timer never keeps the process alive: a loop that ends does not wait for an idle session.
    Deno.unrefTimer(Number(entry.idle));
  }

  /**
   * Forgets a session that is already gone or being ended, without ending it.
   */
  #forget(threadId: string, entry: Entry): void {
    clearTimeout(entry.idle);
    entry.alive = false;
    if (this.#entries.get(threadId) === entry) this.#entries.delete(threadId);
  }

  /**
   * Forgets a session and ends its process.
   */
  #drop(threadId: string, entry: Entry): void {
    this.#forget(threadId, entry);
    entry.process.kill();
  }
}
