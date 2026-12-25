/**
 * @module
 * The vault's thread index on disk (docs/architecture/vault-format.md, ADR-0053): the
 * `threads/` folder, laid out like `tree/`, holding one CRDT document that lists every thread
 * that changed a board in the vault. The folder is made the first time a thread is recorded,
 * so a vault no agent worked in is left as it was. An index from schema 1 is brought up to
 * schema 2, which adds thread states (ADR-0058), as an ordinary change saved with the next
 * save. Records and decisions are saved after a short pause, together with any that follow,
 * as boards are, so a busy agent writes one chunk every half second at most. Until then the
 * index's unsaved changes wait in its crash journal (threadJournal.ts, #829), which the next
 * opening reads back, so a worker or app that ends inside the pause loses none of them. While that
 * journal can't be written they are saved before they are answered instead (#4342).
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import {
  type ThreadDecision,
  ThreadIndex,
  type ThreadRecord,
  type ThreadSummary,
} from "@notorious/model";
import { stopRequested } from "@notorious/protocol";
import { DocumentStore, type SkippedFile, THREADS_FOLDER } from "./document.ts";
import { LOOK_BEFORE_WRITE_MS, SchemaLook } from "./schemaLook.ts";
import { NOTHING_READ, takeInReadable } from "./journalGaps.ts";
import { THREAD_INDEX_JOURNAL, type ThreadJournal } from "./threadJournal.ts";
import { hasFile, type VaultStorage } from "@notorious/storage";
import { FILE_SYSTEM_ERRORS, isFileSystemError } from "./fileFailures.ts";

/**
 * How long recorded threads wait before they are saved, gathering what follows.
 */
export const THREAD_SAVE_DELAY_MS = 500;

/**
 * How long a failed save of the index waits before it is tried again.
 */
export const THREAD_SAVE_RETRY_MS = 10_000;

/**
 * The thread index open in memory, with the store that saves it.
 */
interface OpenIndex {
  readonly store: DocumentStore;
  readonly index: ThreadIndex;
}

/**
 * Opens the thread index when its folder exists, or with `create`, makes the folder first,
 * taking in `recovered`, the changes its crash journal kept, before the index is read. A
 * record the index cannot be read with (one from another document, or from a newer build) is left
 * out. Answers the records left out or not placed as `lacking`, and null for a vault with no index
 * yet that is only being read.
 */
export async function openThreads(
  storage: VaultStorage,
  replica: string,
  create: boolean,
  recovered: readonly Uint8Array[] = [],
): Promise<{ store: DocumentStore; index: ThreadIndex; lacking: Uint8Array[] } | null> {
  if (!(await hasFile(storage, `${THREADS_FOLDER}/doc.json`))) {
    if (!create) return null;
    await DocumentStore.create(storage, THREADS_FOLDER, "threads");
  }
  const store = await DocumentStore.open(storage, THREADS_FOLDER, replica);
  const lacking = takeInReadable(store.document, recovered, (copy) => ThreadIndex.open(copy));
  return { store, index: ThreadIndex.open(store.document), lacking };
}

/**
 * One vault's thread index, opened on first use and saved after each burst of records.
 */
export class VaultThreads {
  readonly #storage: VaultStorage;
  readonly #replica: string;
  /**
   * The open index, or the opening under way; null until something asks for it.
   */
  #opened: Promise<OpenIndex | null> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Why the last save failed, until one goes through.
   */
  #failing: string | null = null;
  #skipped: readonly SkippedFile[] = [];
  /**
   * Where the index's unsaved changes wait for its save, or null when nothing is journaled.
   */
  readonly #journal: ThreadJournal | null;
  /**
   * The looks at the other devices' files of the open index (ADR-0308).
   */
  readonly #look: SchemaLook;
  /**
   * The open index's store, once it is open.
   */
  #store: DocumentStore | null = null;

  constructor(storage: VaultStorage, replica: string, journal: ThreadJournal | null = null) {
    this.#storage = storage;
    this.#replica = replica;
    this.#journal = journal;
    this.#look = new SchemaLook(storage, replica);
  }

  /**
   * True when another device updated the open index past what this build reads (ADR-0308): its
   * records are kept in the crash journal and not written, and a decision is refused.
   */
  get newer(): boolean {
    return this.#store !== null && this.#store.refusal !== null;
  }

  /**
   * True when the open index holds a schema from another device that cannot be read at all.
   */
  get unreadable(): boolean {
    return this.#store !== null && this.#store.unreadable !== null;
  }

  /**
   * Looks at the other devices' files of the open index, unless a look no older than `maxAgeMs`
   * was made (ADR-0308). An index nobody has asked for is not open and is read, and refused if
   * newer, when it is. Records kept while the index was shut are saved once it is readable again,
   * and a crash journal that could not be read as the index opened is taken in once it can be.
   */
  async check(maxAgeMs: number = 0): Promise<void> {
    const opened = await this.#openedOrNull();
    if (opened === null || opened === undefined) return;
    await this.#takeInLate(opened.store);
    const found = await this.#look.look(opened.store, maxAgeMs);
    if (found === "returned" && opened.store.dirty) this.#changed(opened.store);
  }

  /**
   * Takes in what the crash journal held when it could be read only after the index opened (another
   * program held it), so a decision made before a crash shows again, and saves it soon.
   */
  async #takeInLate(store: DocumentStore): Promise<void> {
    const taken = await this.#journal?.takeInLate(
      THREAD_INDEX_JOURNAL,
      store.document,
      (copy) => ThreadIndex.open(copy),
    );
    if (taken !== true) return;
    this.#changed(store);
    await this.#journaled(store);
  }

  /**
   * Why the last save of the index failed, or null when saves go through.
   */
  get saveProblem(): string | null {
    return this.#failing;
  }

  /**
   * The open index, making its folder when `create` is set and the vault has none yet.
   */
  async #open(create: boolean): Promise<OpenIndex | null> {
    // Openings run one after another, so two records at once never open two stores that would
    // write the same chunk numbers. The first record in a vault without an index makes it.
    let opening = this.#opened ?? this.#openFromDisk(false);
    if (create) opening = opening.then((opened) => opened ?? this.#openFromDisk(true));
    this.#opened = opening;
    try {
      const opened = await opening;
      this.#skipped = opened?.store.skipped ?? [];
      this.#store = opened?.store ?? null;
      return opened;
    } catch (error) {
      // An opening that failed (a disk that was not there) is tried again next time.
      if (this.#opened === opening) this.#opened = null;
      throw error;
    }
  }

  /**
   * Opens the index from disk with what its crash journal kept, from a worker or app that
   * ended before saving, and saves that soon.
   */
  async #openFromDisk(create: boolean): Promise<OpenIndex | null> {
    // A journal that cannot be read leaves only the chunks for now, and stays as it is.
    const read = await this.#journal?.tryRead(THREAD_INDEX_JOURNAL) ?? NOTHING_READ;
    const opened = await openThreads(this.#storage, this.#replica, create, read.records);
    if (opened === null) return null;
    this.#journal?.gaps.opened(THREAD_INDEX_JOURNAL, read, opened.lacking);
    if (read.records.length === 0) return opened;
    if (opened.store.dirty) this.#changed(opened.store);
    // A journal whose changes the chunks already hold is left from before; it is cleared.
    else await this.#journal?.clear(THREAD_INDEX_JOURNAL);
    return opened;
  }

  /**
   * Saves the index after a short pause, with any change that follows.
   */
  #changed(store: DocumentStore): void {
    if (this.#timer === null) this.#schedule(store, THREAD_SAVE_DELAY_MS);
  }

  /**
   * Has the index's crash journal hold what is unsaved now. Answers whether it does; a vault with no
   * journal has nothing better than memory.
   */
  async #journaled(store: DocumentStore): Promise<boolean> {
    return await this.#journal?.write(THREAD_INDEX_JOURNAL, () => store.unsaved()) ?? true;
  }

  /**
   * Settles once the index's unsaved changes are where the end of this worker can't lose them, which
   * the answer waits for since no other worker holds them (ADR-0317): in its crash journal, or in a
   * chunk while the journal can't be written. A disk that refuses both is told in the vault's health,
   * never refused, and the save is tried again. Nobody hears a worker asked to stop, so it saves
   * nothing more for an answer.
   */
  async #kept(store: DocumentStore): Promise<void> {
    if (await this.#journaled(store) || stopRequested()) return;
    this.#stopTimer();
    await this.#saveOrRetry(store);
  }

  /**
   * Stops a save that is waiting its turn.
   */
  #stopTimer(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /**
   * Keeps `records`, all or none, and saves them after a short pause.
   */
  async record(records: readonly ThreadRecord[]): Promise<void> {
    if (records.length === 0) return;
    const opened = await this.#open(true);
    if (opened === null) return;
    // An index another device updated is not written: the records wait in the journal for a
    // build that can (ADR-0308).
    await this.check(LOOK_BEFORE_WRITE_MS);
    opened.index.record(records);
    this.#changed(opened.store);
    await this.#kept(opened.store);
  }

  /**
   * Records that someone accepted or discarded `thread`'s work at `at`, making the index when
   * the vault has none yet, and answers the thread as it now stands. Saved after a short pause.
   */
  async decide(thread: string, decision: ThreadDecision, at: number): Promise<ThreadSummary> {
    const opened = await this.#open(true);
    if (opened === null) {
      throw new InvalidOperationError({ message: "the vault's thread index could not be made" });
    }
    // A decision is the person's, so it is refused by name instead of kept for later.
    await this.check(LOOK_BEFORE_WRITE_MS);
    if (opened.store.refusal !== null) throw opened.store.refusal;
    const summary = opened.index.decide(thread, decision, at);
    this.#changed(opened.store);
    await this.#kept(opened.store);
    return summary;
  }

  /**
   * Saves the index after `delay`; a save that fails keeps the records and tries again later.
   */
  #schedule(store: DocumentStore, delay: number): void {
    this.#timer = setTimeout(() => {
      this.#timer = null;
      // A shut index writes nothing; the journal keeps what it holds.
      if (store.refusal !== null) return;
      void this.#saveOrRetry(store);
    }, delay);
  }

  /**
   * Saves the index now, and again after a while when that fails. A disk that refuses the save is
   * kept as the index's save problem; anything else is logged as well.
   */
  async #saveOrRetry(store: DocumentStore): Promise<void> {
    try {
      await this.#save(store);
    } catch (error) {
      if (!isFileSystemError(error)) logFailure(error, "vault-worker");
      if (this.#timer === null) this.#schedule(store, THREAD_SAVE_RETRY_MS);
    }
  }

  /**
   * Saves the index's pending records, keeping why it failed until a save goes through. The
   * journal then holds what is unsaved still: nothing, and it is removed, unless more came in
   * meanwhile.
   */
  async #save(store: DocumentStore): Promise<void> {
    if (store.refusal !== null) return;
    try {
      await store.save();
      this.#failing = null;
      await this.#journaled(store);
    } catch (error) {
      this.#failing = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  /**
   * The threads that changed `board` (every thread, with null), the latest first.
   */
  async list(board: string | null, limit?: number): Promise<ThreadSummary[]> {
    const opened = await this.#open(false);
    return opened === null ? [] : opened.index.list(board, limit);
  }

  /**
   * One thread as the index holds it, or null when it holds none.
   */
  async get(thread: string): Promise<ThreadSummary | null> {
    const opened = await this.#open(false);
    return opened === null ? null : opened.index.get(thread);
  }

  /**
   * Files skipped as damaged when the index was opened.
   */
  get skipped(): readonly SkippedFile[] {
    return this.#skipped;
  }

  /**
   * Saves pending records now.
   */
  async flush(): Promise<void> {
    this.#stopTimer();
    const opened = await this.#openedOrNull();
    if (opened !== null) await this.#save(opened.store);
  }

  /**
   * The index the opening under way or done gave, or null when none was asked for or it found
   * none. An opening that failed is null here too: its failure is thrown to whoever opened the
   * index, so a disk that refused it is passed over here and any other failure is logged.
   */
  async #openedOrNull(): Promise<OpenIndex | null> {
    if (this.#opened === null) return null;
    return await this.#opened.catch((error) =>
      loggedFallback(error, null, "vault-worker", ...FILE_SYSTEM_ERRORS)
    );
  }
}
