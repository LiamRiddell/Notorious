/**
 * @module
 * Each thread's messages on disk (docs/architecture/vault-format.md, ADR-0056): one CRDT
 * document per thread at `docs/<thread id>/`, of kind `thread`, beside the boards. A thread's
 * folder is made by its first message, so a thread nobody posted to has none. Messages are
 * saved after a short pause, together with any that follow, as the thread index is, and the
 * latest few threads stay open. Until then a thread's unsaved messages wait in its crash
 * journal (threadJournal.ts, #829), which the thread's next opening reads back, so a worker or
 * app that ends inside the pause loses none of them.
 *
 * ```mermaid
 * flowchart LR
 *   POST["post"] --> OPEN["open or make docs/thread"]
 *   OPEN --> KEEP["ThreadMessages.post"]
 *   KEEP --> JOURNAL["crash journal, before the answer"]
 *   KEEP --> SAVE["saved after 500 ms"]
 *   READ["read"] --> OPEN
 *   JOURNAL -.->|"next opening"| OPEN
 * ```
 *
 * The boundary: only a thread whose id is a vault id has messages, since its folder is named
 * by it; the core gives every agent session such an id (ADR-0053). A folder under that name
 * that holds another kind of document (a board) is refused, never read as a thread.
 */
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import type { ThreadMessageView, ThreadPageView } from "@notorious/protocol";
import { ThreadMessages, ThreadMessagesError } from "@notorious/model";
import { boardFolder, DocumentStore, type SkippedFile } from "./document.ts";
import { LOOK_BEFORE_WRITE_MS, SchemaLook } from "./schemaLook.ts";
import { ID_PATTERN } from "./ids.ts";
import { importRecovered, type ThreadJournal } from "./threadJournal.ts";
import { hasFile, type VaultStorage } from "@notorious/storage";
import { isFileSystemError } from "./fileFailures.ts";

/**
 * How long posted messages wait before they are saved, gathering what follows.
 */
export const MESSAGE_SAVE_DELAY_MS = 500;

/**
 * How long a failed save of a thread waits before it is tried again.
 */
export const MESSAGE_SAVE_RETRY_MS = 10_000;

/**
 * The most threads kept open at once; the one used longest ago is saved and let go first.
 */
export const MAX_OPEN_THREADS = 16;

/**
 * One open thread: its store and messages, and the save waiting to run.
 */
interface OpenThread {
  readonly store: DocumentStore;
  readonly messages: ThreadMessages;
  timer: ReturnType<typeof setTimeout> | null;
  /**
   * How many changes the thread has taken, so a save clears its journal only when none came in
   * while it was writing.
   */
  changes: number;
  /**
   * The looks at the other devices' files of this thread (ADR-0308).
   */
  readonly look: SchemaLook;
}

/**
 * The folder of thread `thread`'s messages, refusing a thread whose id is not a vault id.
 */
export function threadFolder(thread: string): string {
  if (typeof thread !== "string" || !ID_PATTERN.test(thread)) {
    throw new ThreadMessagesError("other_thread", "only a thread with a vault id has messages");
  }
  return boardFolder(thread);
}

/**
 * Opens thread `thread`'s messages when its folder exists, or with `create`, makes the folder
 * first, taking in `recovered`, the changes its crash journal kept, before the messages are
 * read. A journal the thread cannot be read with (one from another thread) is left out.
 * Answers null for a thread with no messages that is only being read.
 */
export async function openThreadMessages(
  storage: VaultStorage,
  replica: string,
  thread: string,
  create: boolean,
  recovered: readonly Uint8Array[] = [],
): Promise<{ store: DocumentStore; messages: ThreadMessages } | null> {
  const folder = threadFolder(thread);
  if (!(await hasFile(storage, `${folder}/doc.json`))) {
    if (!create) return null;
    await DocumentStore.create(storage, folder, "thread");
  }
  const store = await DocumentStore.open(storage, folder, replica);
  if (store.manifest.kind !== "thread") {
    throw new ThreadMessagesError("not_a_thread", "that id names a document that is not a thread");
  }
  if (importRecovered(store.document, recovered) === 0) {
    return { store, messages: ThreadMessages.open(thread, store.document) };
  }
  try {
    return { store, messages: ThreadMessages.open(thread, store.document) };
  } catch (error) {
    // The recovered records left a thread this build cannot read, so it opens again as saved,
    // without them. Anything else is a fault and goes on.
    if (!(error instanceof ThreadMessagesError)) throw error;
    return await openThreadMessages(storage, replica, thread, create);
  }
}

/**
 * Every thread's messages in one vault, each opened on first use and saved after each burst.
 */
export class VaultThreadMessages {
  readonly #storage: VaultStorage;
  readonly #replica: string;
  /**
   * The threads' openings, done or under way, the one used longest ago first.
   */
  readonly #openings = new Map<string, Promise<OpenThread | null>>();
  /**
   * The threads open now. A thread is let go only when it has nothing left to save, so no two
   * stores of one thread ever write chunks at once.
   */
  readonly #ready = new Map<string, OpenThread>();
  /**
   * Why the last save of each thread failed, until one goes through.
   */
  readonly #failing = new Map<string, string>();
  readonly #skipped = new Map<string, readonly SkippedFile[]>();
  /**
   * Where each thread's unsaved messages wait for its save, or null when nothing is journaled.
   */
  readonly #journal: ThreadJournal | null;

  constructor(storage: VaultStorage, replica: string, journal: ThreadJournal | null = null) {
    this.#storage = storage;
    this.#replica = replica;
    this.#journal = journal;
  }

  /**
   * Why a thread's last save failed, or null when saves go through.
   */
  get saveProblem(): string | null {
    return [...this.#failing.values()][0] ?? null;
  }

  /**
   * Files skipped as damaged in the threads opened so far.
   */
  get skipped(): readonly SkippedFile[] {
    return [...this.#skipped.values()].flat();
  }

  /**
   * How many threads are open now.
   */
  get openCount(): number {
    return this.#ready.size;
  }

  /**
   * The open threads another device updated past what this build reads (ADR-0308): they can still
   * be read, nothing is posted to them, and what is kept for them waits in the crash journal.
   */
  get newerThreads(): string[] {
    return [...this.#ready].filter(([, opened]) => opened.store.refusal !== null)
      .map(([thread]) => thread);
  }

  /**
   * The open threads that hold a schema from another device that cannot be read at all.
   */
  get unreadableThreads(): string[] {
    return [...this.#ready].filter(([, opened]) => opened.store.unreadable !== null)
      .map(([thread]) => thread);
  }

  /**
   * Looks at the other devices' files of every open thread, one after the other, unless a look
   * no older than `maxAgeMs` was made (ADR-0308). A thread that is not open is read, and refused
   * if newer, when it is opened.
   */
  async check(maxAgeMs: number = 0): Promise<void> {
    for (const opened of [...this.#ready.values()]) await this.#watch(opened, maxAgeMs);
  }

  /**
   * One thread's look; messages kept while it was shut are saved once it is readable again.
   */
  async #watch(opened: OpenThread, maxAgeMs: number): Promise<void> {
    const found = await opened.look.look(opened.store, maxAgeMs);
    if (found !== "returned" || !opened.store.dirty) return;
    for (const [thread, each] of this.#ready) if (each === opened) this.#changed(thread, opened);
  }

  /**
   * Keeps `message` in thread `thread`, making the thread's folder when it has none, and
   * answers the message as kept once its crash journal holds it, since no other worker does
   * until it is saved after a short pause. A journal that cannot be written is reported in the
   * vault's health, never refused.
   */
  async post(thread: string, message: ThreadMessageView): Promise<ThreadMessageView> {
    // A thread let go while its opening was answered is opened once more.
    for (let attempt = 0; attempt < 2; attempt++) {
      const opened = await this.#opened(thread, true);
      if (opened === null || this.#ready.get(thread) !== opened) continue;
      // A thread another device updated past this build is read-only: refused by name.
      await this.#watch(opened, LOOK_BEFORE_WRITE_MS);
      if (opened.store.refusal !== null) throw opened.store.refusal;
      const kept = opened.messages.post(message);
      this.#changed(thread, opened);
      this.#letGo();
      await this.#journal?.write(thread, () => opened.store.unsaved());
      return kept;
    }
    throw new ThreadMessagesError("not_a_thread", "the thread could not be opened");
  }

  /**
   * A page of thread `thread`'s messages, oldest first (ThreadMessages.read); a thread with no
   * messages answers an empty page.
   */
  async read(thread: string, before: string | null, limit: number): Promise<ThreadPageView> {
    const opened = await this.#opened(thread, false);
    this.#letGo();
    return opened === null ? { messages: [], more: false } : opened.messages.read(before, limit);
  }

  /**
   * Saves every open thread's pending messages now.
   */
  async flush(): Promise<void> {
    for (const [thread, opened] of [...this.#ready]) {
      if (opened.timer !== null) clearTimeout(opened.timer);
      opened.timer = null;
      await this.#save(thread, opened);
    }
  }

  /**
   * The open thread `thread`, opening it (and with `create`, making its folder) when it is
   * not open.
   */
  async #opened(thread: string, create: boolean): Promise<OpenThread | null> {
    threadFolder(thread);
    // Openings of one thread run one after another, so two posts at once never open two
    // stores that would write the same chunk numbers.
    let opening = this.#openings.get(thread) ?? this.#start(thread, false);
    if (create) opening = opening.then((opened) => opened ?? this.#start(thread, true));
    // Moved to the end: the latest used.
    this.#openings.delete(thread);
    this.#openings.set(thread, opening);
    try {
      const opened = await opening;
      if (opened === null && this.#openings.get(thread) === opening) {
        this.#openings.delete(thread);
      }
      return opened;
    } catch (error) {
      // An opening that failed (a disk that was not there) is tried again next time.
      if (this.#openings.get(thread) === opening) this.#openings.delete(thread);
      throw error;
    }
  }

  /**
   * Opens thread `thread` from disk, keeping the files it skipped as damaged, with what its
   * crash journal kept from a worker or app that ended before saving, which is saved soon.
   */
  async #start(thread: string, create: boolean): Promise<OpenThread | null> {
    // A journal that cannot be read leaves only the chunks; why is logged.
    const recovered =
      await this.#journal?.read(thread).catch((error) =>
        loggedFallback(error, [], "vault-worker")
      ) ?? [];
    const found = await openThreadMessages(
      this.#storage,
      this.#replica,
      thread,
      create,
      recovered,
    );
    if (found === null) return null;
    this.#skipped.set(thread, found.store.skipped);
    const look = new SchemaLook(this.#storage, this.#replica);
    const opened: OpenThread = { ...found, timer: null, changes: 0, look };
    this.#ready.set(thread, opened);
    if (recovered.length === 0) return opened;
    if (found.store.dirty) this.#changed(thread, opened);
    // A journal whose changes the chunks already hold is left from before; it is cleared.
    else await this.#journal?.clear(thread);
    return opened;
  }

  /**
   * Counts a change to a thread and saves it after a short pause, with any that follow.
   */
  #changed(thread: string, opened: OpenThread): void {
    opened.changes++;
    if (opened.timer === null) this.#schedule(thread, opened, MESSAGE_SAVE_DELAY_MS);
  }

  /**
   * Lets go of the threads used longest ago past MAX_OPEN_THREADS, each only when it has
   * nothing waiting to be saved; one still saving is let go by a later call.
   */
  #letGo(): void {
    for (const thread of [...this.#openings.keys()]) {
      if (this.#ready.size <= MAX_OPEN_THREADS) return;
      const opened = this.#ready.get(thread);
      if (opened === undefined || opened.timer !== null) continue;
      if (opened.store.unsaved() !== null) continue;
      this.#ready.delete(thread);
      this.#openings.delete(thread);
    }
  }

  /**
   * Saves a thread after `delay`; a save that fails keeps its messages and tries again later.
   */
  #schedule(thread: string, opened: OpenThread, delay: number): void {
    opened.timer = setTimeout(() => {
      opened.timer = null;
      // A shut thread writes nothing; the journal keeps what it holds.
      if (opened.store.refusal !== null) return;
      void this.#save(thread, opened).catch((error) => {
        // A disk that refuses the save is kept as the thread's save problem; anything else is
        // logged as well.
        if (!isFileSystemError(error)) logFailure(error, "vault-worker");
        this.#schedule(thread, opened, MESSAGE_SAVE_RETRY_MS);
      });
    }, delay);
  }

  /**
   * Saves a thread's pending messages, keeping why it failed until a save goes through. The
   * journal is cleared once its messages are in a chunk, unless more came in meanwhile; those
   * stay journaled until the next save.
   */
  async #save(thread: string, opened: OpenThread): Promise<void> {
    if (opened.store.refusal !== null) return;
    const before = opened.changes;
    try {
      await opened.store.save();
      this.#failing.delete(thread);
      if (opened.changes === before) await this.#journal?.clear(thread);
    } catch (error) {
      this.#failing.set(thread, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }
}
