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
 * opening reads back, so a worker or app that ends inside the pause loses none of them.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import {
  type ThreadDecision,
  ThreadIndex,
  ThreadIndexError,
  type ThreadRecord,
  type ThreadSummary,
} from "@notorious/model";
import { DocumentStore, type SkippedFile, THREADS_FOLDER } from "./document.ts";
import { LOOK_BEFORE_WRITE_MS, SchemaLook } from "./schemaLook.ts";
import { importRecovered, THREAD_INDEX_JOURNAL, type ThreadJournal } from "./threadJournal.ts";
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
 * journal the index cannot be read with (one from another document) is left out. Answers null
 * for a vault with no index yet that is only being read.
 */
export async function openThreads(
  storage: VaultStorage,
  replica: string,
  create: boolean,
  recovered: readonly Uint8Array[] = [],
): Promise<{ store: DocumentStore; index: ThreadIndex } | null> {
  if (!(await hasFile(storage, `${THREADS_FOLDER}/doc.json`))) {
    if (!create) return null;
    await DocumentStore.create(storage, THREADS_FOLDER, "threads");
  }
  const store = await DocumentStore.open(storage, THREADS_FOLDER, replica);
  if (importRecovered(store.document, recovered) === 0) {
    return { store, index: ThreadIndex.open(store.document) };
  }
  try {
    return { store, index: ThreadIndex.open(store.document) };
  } catch (error) {
    // The recovered records left an index this build cannot read, so it opens again as saved,
    // without them. Anything else is a fault and goes on.
    if (!(error instanceof ThreadIndexError)) throw error;
    return await openThreads(storage, replica, create);
  }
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
   * How many changes the index has taken, so a save clears the journal only when none came in
   * while it was writing.
   */
  #changes = 0;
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
   * newer, when it is. Records kept while the index was shut are saved once it is readable again.
   */
  async check(maxAgeMs: number = 0): Promise<void> {
    const opened = await this.#openedOrNull();
    if (opened === null || opened === undefined) return;
    const found = await this.#look.look(opened.store, maxAgeMs);
    if (found === "returned" && opened.store.dirty) this.#changed(opened.store);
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
    // A journal that cannot be read leaves only the chunks; why is logged.
    const recovered =
      await this.#journal?.read(THREAD_INDEX_JOURNAL).catch((error) =>
        loggedFallback(error, [], "vault-worker")
      ) ?? [];
    const opened = await openThreads(this.#storage, this.#replica, create, recovered);
    if (opened === null || recovered.length === 0) return opened;
    if (opened.store.dirty) this.#changed(opened.store);
    // A journal whose changes the chunks already hold is left from before; it is cleared.
    else await this.#journal?.clear(THREAD_INDEX_JOURNAL);
    return opened;
  }

  /**
   * Counts a change to the index and saves it after a short pause, with any that follow.
   */
  #changed(store: DocumentStore): void {
    this.#changes++;
    if (this.#timer === null) this.#schedule(store, THREAD_SAVE_DELAY_MS);
  }

  /**
   * Writes the index's unsaved changes to its crash journal, which the answer waits for: no
   * other worker holds them until they are saved. A journal that cannot be written is
   * reported in the vault's health, never refused.
   */
  async #journaled(store: DocumentStore): Promise<void> {
    await this.#journal?.write(THREAD_INDEX_JOURNAL, () => store.unsaved());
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
    await this.#journaled(opened.store);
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
    await this.#journaled(opened.store);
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
      void this.#save(store).catch((error) => {
        // A disk that refuses the save is kept as the index's save problem; anything else is
        // logged as well.
        if (!isFileSystemError(error)) logFailure(error, "vault-worker");
        this.#schedule(store, THREAD_SAVE_RETRY_MS);
      });
    }, delay);
  }

  /**
   * Saves the index's pending records, keeping why it failed until a save goes through. The
   * journal is cleared once its changes are in a chunk, unless more came in meanwhile; those
   * stay journaled until the next save.
   */
  async #save(store: DocumentStore): Promise<void> {
    if (store.refusal !== null) return;
    const before = this.#changes;
    try {
      await store.save();
      this.#failing = null;
      if (this.#changes === before) await this.#journal?.clear(THREAD_INDEX_JOURNAL);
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
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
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
