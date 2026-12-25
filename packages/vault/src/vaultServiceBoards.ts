/**
 * @module
 *
 * The vault service's restoring, loading, saving, replaying and unloading of boards.
 */
import {
  ArgumentError,
  ConflictError,
  InvalidOperationError,
  NotFoundError,
} from "@notorious/validation/errors";
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import { Board, CrdtError, readLook } from "@notorious/model";
import { type ReplayArchive } from "@notorious/protocol";
import { archiveFilesTo } from "./archive.ts";
import { openBoard, type RestoreEntry, type TreeChange } from "./boards.ts";
import { boardStamp, othersStamp } from "./boardStamp.ts";
import { boardFolder, DocumentStore } from "./document.ts";
import { ID_PATTERN } from "./ids.ts";
import { otherDevices } from "./seen.ts";
import { FILE_SYSTEM_ERRORS, isFileSystemError } from "./fileFailures.ts";
import { NOTHING_READ, takeInRecords } from "./journalGaps.ts";
import { type VaultHealth } from "./vaultHealth.ts";
import {
  type LoadedBoard,
  SAVE_DELAY_MS,
  SAVE_RETRY_MS,
  UNLOAD_ROUNDS,
  WATCH_BEFORE_SAVE_MS,
} from "./vaultServiceTypes.ts";
import { VaultServiceTree } from "./vaultServiceTree.ts";

/**
 * The vault service's restoring, loading, saving, replaying and unloading of boards.
 */
export abstract class VaultServiceBoards extends VaultServiceTree {
  abstract check(): Promise<VaultHealth>;
  protected abstract watch(board: string, loaded: LoadedBoard): Promise<void>;

  /**
   * Puts removed entries back into the tree, parents before children: projects are made again
   * and boards point at their documents, which removal left on disk. The first entry goes
   * under `parent` when that project still exists, else at the top (a board goes to the Unfiled project instead). A board whose document is
   * gone, or that is already in the tree, is skipped rather than made empty.
   */
  async restore(entries: readonly RestoreEntry[], parent: string | null): Promise<TreeChange> {
    const now = this.entries();
    const isProject = (id: string | null) =>
      id !== null && now.some((entry) => entry.id === id && entry.kind === "project");
    const inTree = new Set(now.flatMap((entry) => entry.documentId ?? []));
    const made = new Map<string, string>();
    let first: string | null = null;
    for (const entry of entries) {
      // An entry whose own parent was skipped goes where the first entry went.
      const under = entry.parent === null
        ? (isProject(parent) ? parent : null)
        : made.get(entry.parent) ?? (isProject(parent) ? parent : null);
      let id: string | null = null;
      if (entry.kind === "project") id = this.tree.createProject(entry.name, under);
      else if (
        entry.documentId !== null && !inTree.has(entry.documentId) &&
        (await this.storage.list(boardFolder(entry.documentId))).length > 0
      ) {
        // A board whose project is gone returns to Unfiled, never to the top (ADR-0186).
        id = this.tree.createBoard(
          entry.name,
          entry.documentId,
          under ?? this.tree.ensureUnfiled(),
        );
      }
      if (id === null) continue;
      // Its icon comes back too; a look the tree no longer takes is left at the default.
      if ((entry.icon ?? null) !== null || (entry.tone ?? null) !== null) {
        const look = readLook(entry.icon, entry.tone);
        this.tree.setLook(id, look.icon, look.tone);
      }
      if (entry.starred === true) this.tree.setStar(id, true);
      made.set(entry.key, id);
      first ??= id;
    }
    return await this.saveTree(first);
  }

  /**
   * Refuses, by name, an id that is not a vault id or names no board in this vault.
   */
  protected assertBoard(board: string): void {
    if (!ID_PATTERN.test(board)) {
      throw new ArgumentError({
        code: "vault.bad-id",
        message: "a board id is a 26-character vault id",
      });
    }
    if (!this.entries().some((entry) => entry.documentId === board)) {
      throw new NotFoundError({
        code: "vault.unknown-board",
        message: `no board ${board} in this vault`,
        context: { board },
      });
    }
  }

  /**
   * Loads a board for the board worker: its whole state as a snapshot, history included, which an
   * empty document can read whether or not the board's history was thinned (ADR-0064). As update
   * bytes the same board costs many times more to write here and to read there (ADR-0712). `connect`
   * is called in the same turn as the state is copied, so what the board takes in after the copy
   * (`onTakenIn`) is heard by whoever connects there, and nothing falls between the two. What the
   * journal gave as the board was loaded is in the state: a board worker that had the board open
   * already, from a vault worker that could not read the journal, takes in what it lacks of the state
   * (#4342).
   */
  async loadBoard(board: string, connect: () => void = () => {}): Promise<Uint8Array> {
    this.assertBoard(board);
    // Loads asked for at once share one, so a board never has two stores writing chunks.
    let loading = this.loading.get(board);
    if (loading === undefined) {
      loading = this.load(board).finally(() => this.loading.delete(board));
      this.loading.set(board, loading);
    }
    const loaded = await loading;
    const state = loaded.store.document.exportSnapshot();
    connect();
    return state;
  }

  /**
   * A copy of a board's whole history, for a replay (ADR-0040) or the search index: the loaded
   * board's, with every batch it has taken in, or one read from its files for a board not loaded,
   * which stays unloaded and is never written to. Its files are its chunks and what a crash left in
   * its journal, read in the order `load` reads them. For a thinned board (ADR-0064) it comes with
   * the archive of the history before the cut, the pieces leading to where its kept history starts.
   */
  async boardHistory(board: string): Promise<{ state: Uint8Array; archive: ReplayArchive }> {
    this.assertBoard(board);
    const loaded = this.boards.get(board) ?? await this.loading.get(board);
    let document = loaded?.store.document;
    if (document === undefined) {
      await this.compaction.settled();
      const journaled = await this.journal?.tryRead(board) ?? NOTHING_READ;
      const store = await DocumentStore.open(this.storage, boardFolder(board), this.replica);
      document = store.document;
      takeInRecords(document, journaled.records);
    }
    // The state is copied before the archive is read, and pieces are never removed under a
    // replay's cut, so the two always match.
    const state = document.exportSnapshot();
    const start = document.historyStart();
    return { state, archive: await archiveFilesTo(this.storage, boardFolder(board), start) };
  }

  /**
   * What the other devices that use a board have read of it (#943, ADR-0229): the document
   * version in each one's newest mark. None when no other device leaves marks.
   */
  async boardSync(board: string): Promise<Uint8Array[]> {
    this.assertBoard(board);
    const marks = await otherDevices(this.storage, boardFolder(board), this.replica);
    return marks.map((mark) => mark.version);
  }

  /**
   * A board's stamp (boardStamp.ts): a fingerprint of its edit files, read without loading the
   * board, so a preview picture can be told from one painted before the board last changed.
   */
  async boardStamp(board: string): Promise<string> {
    this.assertBoard(board);
    return await boardStamp(this.storage, boardFolder(board));
  }

  /**
   * The board as loaded, opening it from its journal and its chunks the first time. The journal is
   * read before the chunks, since a batch only ever moves from the one to the other: a vault worker
   * being replaced may still move one meanwhile, and it is then in the journal as read here or in
   * the chunks read after (journal.ts). The board counts as loaded only once the journal's batches
   * are in it, so a flush or the vault closing meanwhile never empties a journal nobody took in. A
   * board still opening as the vault closes is not opened: nobody will look at it, and what a crash
   * left in its journal is as safe there as it was.
   */
  protected async load(board: string): Promise<LoadedBoard> {
    const known = this.boards.get(board);
    if (known !== undefined) return known;
    const closes = this.closes;
    await this.compaction.settled();
    const journaled = await this.journal?.tryRead(board) ?? NOTHING_READ;
    // The stamp comes first: a file that arrives while the board opens is seen at the next look.
    // A folder the disk refuses to list gives no stamp, so the next look reads it; anything else
    // is logged.
    const seen = await othersStamp(this.storage, boardFolder(board), this.replica).catch(
      (error) => loggedFallback(error, "", "vault-worker", ...FILE_SYSTEM_ERRORS),
    );
    const opened: { store: DocumentStore; board: Board } = await openBoard(
      this.storage,
      board,
      this.replica,
    );
    const loaded: LoadedBoard = {
      store: opened.store,
      timer: null,
      seen,
      looked: performance.now(),
    };
    this.assertStillOpen(closes);
    // Tell the devices that wrote what was just read that it arrived (#943); a failure to write
    // the mark never stops the board opening.
    await opened.store.markSeen().catch((error) =>
      loggedFallback(error, false, "vault-worker", ...FILE_SYSTEM_ERRORS)
    );
    this.assertStillOpen(closes);
    // Nothing is waited for from here on: the board is known with its journal in it, and what it
    // lacks of it is noted, so that no save empties the journal of that.
    const lacking = takeInRecords(loaded.store.document, journaled.records);
    this.journal?.gaps.opened(board, journaled, lacking);
    if (journaled.records.length > 0) this.schedule(board, loaded, SAVE_DELAY_MS);
    this.boards.set(board, loaded);
    return loaded;
  }

  /**
   * Has an open board take in what its crash journal held, read only now because another program held
   * the file as the board opened (#4342), and hands it to the board worker, whose copy lacks it too.
   * It counts as a batch that came in: a save already under way holds none of it, so the journal
   * keeps it until the next one does. A board being let go meanwhile has it the next time it opens.
   */
  protected takeInLate(board: string): void {
    const loaded = this.boards.get(board);
    if (loaded === undefined || this.unloading.has(board)) return;
    const { document } = loaded.store;
    const before = document.version();
    // A copy is read as a board first, so a newer build's journal never shuts an open one.
    const taken = this.journal?.gaps.takeInLate(board, document, (copy) => Board.open(copy));
    if (taken !== true) return;
    this.received.set(board, (this.received.get(board) ?? 0) + 1);
    if (loaded.timer === null && loaded.store.refusal === null) {
      this.schedule(board, loaded, SAVE_DELAY_MS);
    }
    const update = document.exportSince(before);
    for (const listener of this.takenInListeners) listener(board, update);
  }

  /**
   * Throws when the vault was closed since it had been closed `closes` times.
   */
  private assertStillOpen(closes: number): void {
    if (this.closes === closes) return;
    throw new InvalidOperationError({ message: "the vault closed while the board was opening" });
  }

  /**
   * Takes in a batch of a board's changes from the board worker, and saves them after a
   * short pause, together with any that follow. Answers false for a board no longer loaded,
   * or a batch that cannot be taken in, which the vault's health lists among the skipped
   * (#476); either way the board worker keeps the batch. A board shut to writes for a newer
   * schema (ADR-0304) takes the batch into memory and the crash journal, which keeps it for the
   * build that can write the board, and does not schedule a save.
   */
  append(board: string, update: Uint8Array): boolean {
    const loaded = this.boards.get(board);
    if (loaded === undefined || this.unloading.has(board)) return false;
    try {
      loaded.store.document.import(update);
    } catch (error) {
      const problem = error instanceof CrdtError ? error.problem : "corrupt";
      this.refused.set(`${board} ${problem}`, { path: boardFolder(board), problem });
      return false;
    }
    this.received.set(board, (this.received.get(board) ?? 0) + 1);
    this.kept.set(board, this.journal?.append(board, update) ?? Promise.resolve(true));
    if (loaded.timer === null && loaded.store.refusal === null) {
      this.schedule(board, loaded, SAVE_DELAY_MS);
    }
    return true;
  }

  /**
   * Saves a board after `delay`; a save that fails keeps the changes and tries again later.
   */
  protected schedule(board: string, loaded: LoadedBoard, delay: number): void {
    loaded.timer = setTimeout(() => {
      loaded.timer = null;
      void this.save(board, loaded).catch((error) => this.saveFailed(board, loaded, error));
    }, delay);
  }

  /**
   * Stops a board's save that is waiting its turn.
   */
  protected stopTimer(loaded: LoadedBoard): void {
    if (loaded.timer !== null) clearTimeout(loaded.timer);
    loaded.timer = null;
  }

  /**
   * Answers a board's failed save: a disk that refused it is kept as the board's save problem,
   * which the vault's health reports, and any other failure is logged as well. Either way the
   * save is tried again later.
   */
  protected saveFailed(board: string, loaded: LoadedBoard, error: unknown): void {
    if (!isFileSystemError(error)) logFailure(error, "vault-worker");
    this.retryLater(board, loaded);
  }

  /**
   * Tries a board's failed save again after a pause, unless the board is gone or a save is
   * already waiting for its turn (#1121).
   */
  protected retryLater(board: string, loaded: LoadedBoard): void {
    if (this.boards.get(board) !== loaded || loaded.timer !== null) return;
    this.schedule(board, loaded, SAVE_RETRY_MS);
  }

  /**
   * Saves a board's pending changes, keeping why it failed until a save goes through.
   */
  protected async save(board: string, loaded: LoadedBoard): Promise<void> {
    const before = this.received.get(board) ?? 0;
    // Another device may have migrated the board since the last look: nothing is written over
    // a schema this build cannot read (ADR-0304). The edits stay in memory and in the journal.
    if (performance.now() - loaded.looked >= WATCH_BEFORE_SAVE_MS) {
      await this.watch(board, loaded);
    }
    if (loaded.store.refusal !== null) {
      this.failing.delete(board);
      return;
    }
    try {
      await loaded.store.save();
      this.failing.delete(board);
      // The journal is cleared once its batches are in a chunk, unless more came in meanwhile;
      // those stay journaled until the next save.
      if ((this.received.get(board) ?? 0) === before) {
        this.journal?.gaps.settle(board, loaded.store.document);
        await this.journal?.clear(board);
      }
      for (const listener of this.savedListeners) listener(board, before);
    } catch (error) {
      this.failing.set(board, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  /**
   * Settles once the last batch `append` took in for `board` is kept where a crash of this
   * worker cannot lose it (ADR-0317): true once its crash journal record is written, false when
   * the journal refused it (full) or could not write it, so only the board's next chunk keeps
   * it. A vault started without a journal (the tests) keeps a batch in memory only, so it says
   * true at once, as before. True for a board with no batch taken in.
   */
  whenKept(board: string): Promise<boolean> {
    return this.kept.get(board) ?? Promise.resolve(true);
  }

  /**
   * How many batches a board has taken in since the vault opened.
   */
  receivedCount(board: string): number {
    return this.received.get(board) ?? 0;
  }

  /**
   * Tells `listener` each time a board saves, with how many of its batches the chunk holds;
   * answers a function that stops it.
   */
  onSaved(listener: (board: string, through: number) => void): () => void {
    this.savedListeners.add(listener);
    return () => this.savedListeners.delete(listener);
  }

  /**
   * Notes whether the board worker at the other end of `port` still lacks something it was handed
   * (`onTakenIn`): a person is typing in a note that changes, or it has not read the message yet. The
   * health tells the person so until it has everything (`journalUnread`).
   */
  boardLacks(port: MessagePort, lacking: boolean): void {
    if (lacking) this.lackingPorts.add(port);
    else this.lackingPorts.delete(port);
  }

  /**
   * Tells `listener` what a board took in that did not come from its board worker, as one update: what
   * its crash journal held, read only after the board was loaded (`takeInLate`). Answers a function
   * that stops it.
   */
  onTakenIn(listener: (board: string, update: Uint8Array) => void): () => void {
    this.takenInListeners.add(listener);
    return () => this.takenInListeners.delete(listener);
  }

  /**
   * Saves a board's pending changes now. A save that fails is tried again after a pause with
   * no further edit needed, and the failure is still thrown to the caller (#1121).
   */
  async flush(board: string): Promise<void> {
    const loaded = this.boards.get(board);
    if (loaded === undefined) return;
    this.stopTimer(loaded);
    try {
      await this.save(board, loaded);
    } catch (error) {
      this.retryLater(board, loaded);
      throw error;
    }
  }

  /**
   * The heads of a loaded board's version on disk, once its pending changes are saved, or null for
   * a board that is not loaded. A change that comes in during the save may not be among them. They
   * name only what a crash cannot take back, so a place somebody last looked can be kept as them
   * (ADR-0719). Rejects when the save fails.
   */
  async savedHeads(board: string): Promise<string[] | null> {
    this.assertBoard(board);
    await this.flush(board);
    return this.boards.get(board)?.store.savedHeads() ?? null;
  }

  /**
   * Saves a board's pending changes and lets it go. A board that cannot be saved is kept, with
   * its changes, so nothing is lost while the disk is full. From the moment it starts the board
   * takes no new batch (the board worker keeps what it sends), and it saves again until nothing
   * is left unsaved, so a change that came in during a save is never dropped with the board
   * (#1121).
   */
  async unload(board: string): Promise<void> {
    const loaded = this.boards.get(board);
    if (loaded === undefined) return;
    this.unloading.add(board);
    try {
      for (let round = 0;; round++) {
        await this.flush(board);
        // A board shut to writes keeps its edits in the journal, so it cannot be saved empty.
        if (!loaded.store.dirty || loaded.store.refusal !== null) break;
        if (round >= UNLOAD_ROUNDS) {
          throw new ConflictError({
            code: "vault.busy",
            message: "the board kept changing while it was saved",
          });
        }
      }
      this.stopTimer(loaded);
      this.boards.delete(board);
      void this.journal?.release(board);
      this.kept.delete(board);
      this.reopen.delete(board);
      // Every change is saved and nothing writes to this store again: compacted next, then freed.
      this.compaction.queue(loaded.store, this.retention(), true);
    } finally {
      this.unloading.delete(board);
    }
  }

  /**
   * Waits for the compactions queued so far.
   */
  async compactions(): Promise<void> {
    await this.compaction.settled();
  }

  /**
   * Tries every failing save again now ("Try again"), and answers the health after.
   */
  async retrySaves(): Promise<VaultHealth> {
    for (const board of [...this.failing.keys()]) {
      const loaded = this.boards.get(board);
      if (loaded === undefined) {
        this.failing.delete(board);
        continue;
      }
      this.stopTimer(loaded);
      await this.save(board, loaded).catch((error) => this.saveFailed(board, loaded, error));
    }
    return await this.check();
  }
}
