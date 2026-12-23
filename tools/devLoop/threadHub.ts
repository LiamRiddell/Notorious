/**
 * @module
 * Everything the loop needs to run several threads at once (ADR-0640), in one object the loop owns:
 * the scheduler that lets up to a cap of threads run and queues the rest, the table of file leases and
 * its mirror for the guard hook, the settings file each thread's agent is started with (it names the
 * thread and the lease file), and the notes that tell a thread what it is waiting for.
 */
import { join } from "@std/path";
import { ArgumentError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { editedFiles, formattedFiles } from "./claudeStream.ts";
import { LeaseMirror } from "./leaseFile.ts";
import { type Grant, leaseKey, LeaseTable, repositoryPath } from "./leaseTable.ts";
import { guardSettings } from "./safety.ts";
import { DEFAULT_THREAD_CAP, ThreadScheduler } from "./threadScheduler.ts";

/**
 * Where the loop says things to a thread: a note in its conversation.
 */
export type TellThread = (thread: string, words: string) => Promise<unknown>;

/**
 * What the hub is made from.
 */
export interface ThreadHubOptions {
  /**
   * The feedback store's folder: the lease file and the thread settings live in it.
   */
  readonly folder: string;
  readonly root: string;
  readonly cap?: number | undefined;
  readonly tell: TellThread;
  /**
   * The words that name a thread to a person, such as "thread 2"; the thread's own number.
   */
  readonly nameOf: (thread: string) => Promise<string>;
}

const THREAD_ID = /^fb-[0-9a-z]{6,12}-[0-9a-f]{6}$/;

/**
 * The state of the loop's concurrent threads.
 */
export class ThreadHub {
  readonly scheduler: ThreadScheduler;
  readonly leases = new LeaseTable();
  readonly #options: ThreadHubOptions;
  readonly #mirror: LeaseMirror;
  readonly #told = new Set<string>();
  readonly #settings = new Set<string>();

  constructor(options: ThreadHubOptions) {
    this.#options = options;
    this.#mirror = new LeaseMirror(this.leaseFile);
    this.scheduler = new ThreadScheduler({
      cap: options.cap ?? DEFAULT_THREAD_CAP,
      onQueued: (thread, ahead) => {
        const others = this.scheduler.running;
        const words = `Waiting for a free slot: ${others} other thread(s) are working` +
          `${ahead > 0 ? ` and ${ahead} more wait before this one` : ""}.`;
        void options.tell(thread, words).catch((error: unknown) =>
          loggedFallback(error, undefined, "process")
        );
      },
    });
  }

  /**
   * The lease file the guard hook reads.
   */
  get leaseFile(): string {
    return join(this.#options.folder, "leases.json");
  }

  /**
   * Removes the thread settings files a loop that died left behind, then writes the empty table, so
   * a hook that starts first finds a lease file to read.
   */
  async open(): Promise<void> {
    for await (const entry of Deno.readDir(this.#options.folder)) {
      if (entry.isFile && /^devloop\.fb-[0-9a-z]+-[0-9a-f]+\.settings\.json$/.test(entry.name)) {
        await Deno.remove(join(this.#options.folder, entry.name)).catch((error: unknown) =>
          loggedFallback(error, undefined, "process", Deno.errors.NotFound)
        );
      }
    }
    await this.#mirror.write(this.leases);
  }

  /**
   * The settings file for `thread`'s agent, written the first time it is asked for: the loop's
   * guard and deny list, plus the thread and the lease file for the hook. A design thread's also
   * fences the vendored kit.
   */
  async settingsFor(thread: string, designPick = false): Promise<string> {
    // The id goes into a file name and a shell command, so only the shape a thread id has is allowed.
    if (!THREAD_ID.test(thread)) {
      throw new ArgumentError({ message: "a thread id has the shape fb-<time>-<hex>" });
    }
    const path = join(this.#options.folder, `devloop.${thread}.settings.json`);
    if (!this.#settings.has(path)) {
      await Deno.writeTextFile(
        path,
        guardSettings(this.#options.root, { thread, file: this.leaseFile, designPick }),
      );
      this.#settings.add(path);
    }
    return path;
  }

  /**
   * Reads one line of `thread`'s agent stream: the first edit of a file asks for its lease. A
   * thread that has to wait is told once, and the table is mirrored for the hook.
   */
  observe(thread: string, line: string): void {
    for (const file of [...editedFiles(line), ...formattedFiles(line)]) {
      const key = leaseKey(repositoryPath(this.#options.root, file));
      if (key === null) continue;
      const answer = this.leases.request(thread, key);
      void this.#mirror.write(this.leases);
      if (answer === "granted") continue;
      void this.#announce(thread, key, answer);
    }
  }

  /**
   * Ends everything `thread` holds or waits for (its run finished, failed or was stopped), and
   * tells the threads that were waiting on it: who now holds the file they need, and any request
   * that would now close a loop of waits and so was refused.
   */
  async release(thread: string): Promise<void> {
    const { granted, refused } = this.leases.releaseAll(thread);
    for (const told of [...this.#told]) if (told.startsWith(`${thread}\n`)) this.#told.delete(told);
    await this.#mirror.write(this.leases);
    for (const grant of granted) void this.#granted(grant, thread);
    for (const edge of refused) void this.#announce(edge.thread, edge.key, "refused");
    for (const edge of this.leases.waiting()) void this.#announce(edge.thread, edge.key, "waiting");
  }

  /**
   * Removes the thread settings files this hub wrote. The lease file stays, as the last table the
   * loop wrote: a hook that is still running reads it until its agent ends. The writes of the table
   * that `observe` started end first, so none is left running in the folder after this returns.
   */
  async close(): Promise<void> {
    await this.#mirror.settled();
    for (const path of this.#settings) {
      await Deno.remove(path).catch((error: unknown) =>
        loggedFallback(error, undefined, "process", Deno.errors.NotFound)
      );
    }
    this.#settings.clear();
  }

  /**
   * The files held by threads now, which are not the owner's uncommitted work.
   */
  heldFiles(): Set<string> {
    return new Set(this.leases.toFile().leases.map((lease) => lease.key));
  }

  async #announce(thread: string, key: string, answer: "waiting" | "refused"): Promise<void> {
    const holder = this.leases.holderOf(key);
    // Each thread is told once for each file, answer and holder, so a changed holder is news.
    const told = `${thread}\n${key}\n${answer}\n${holder ?? ""}`;
    if (this.#told.has(told)) return;
    this.#told.add(told);
    const who = holder === undefined ? "another thread" : await this.#name(holder);
    const words = answer === "waiting"
      ? `Waiting for ${who} to finish with ${key}, so the two threads never write the same file at once.`
      : `I cannot edit ${key} while ${who} holds it and would wait for me, so I will carry on with the files I already have.`;
    await this.#options.tell(thread, words).catch((error: unknown) =>
      loggedFallback(error, undefined, "process")
    );
  }

  async #granted(grant: Grant, from: string): Promise<void> {
    const who = await this.#name(from);
    await this.#options.tell(grant.thread, `${who} is done with ${grant.key}, so I can go on.`)
      .catch((error: unknown) => loggedFallback(error, undefined, "process"));
  }

  async #name(thread: string): Promise<string> {
    return await this.#options.nameOf(thread).catch((error: unknown) =>
      loggedFallback(error, "another thread", "process")
    );
  }
}
