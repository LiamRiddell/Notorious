/**
 * @module
 *
 * The vault service: one vault's boards, tree and settings, kept in its folder, with its threads, devices, health, assets and encryption.
 */
import {
  ArgumentError,
  fallbackWhenExpected,
  LimitExceededError,
  toNotoriousError,
} from "@notorious/validation/errors";
import { logError, logFailure, loggedFallback } from "@notorious/validation/errorReports";
import { type ThreadDecision, type ThreadRecord, type ThreadSummary } from "@notorious/model";
import {
  type ImageAsset,
  type RowFile,
  type ThreadMessageView,
  type ThreadPageView,
} from "@notorious/protocol";
import { keyedBlobNamer, SwitchingBlobNamer } from "./blobs.ts";
import { createVaultWithTree, openVaultWithTree } from "./vaultStarts.ts";
import { othersStamp } from "./boardStamp.ts";
import { boardFolder, THREADS_FOLDER, TREE_FOLDER } from "./document.ts";
import { ID_PATTERN } from "./ids.ts";
import {
  Conversion,
  conversionNames,
  type ConversionProgress,
  filesKeyOf,
  VaultEncryptionError,
} from "./encryptExisting.ts";
import { encryptionOf } from "./encryption.ts";
import {
  MANIFEST_FILE,
  manifestText,
  parseManifest,
  signedManifest,
  VAULT_FORMAT_VERSION,
} from "./vault.ts";
import { readText } from "@notorious/storage";
import { FILE_SYSTEM_ERRORS } from "./fileFailures.ts";
import { journalProblem } from "./journal.ts";
import { documentFolders } from "./contentFiles.ts";
import { VaultAssets } from "./vaultAssets.ts";
import { getImageFile, getRowFile, isDiskFull, putImageFile, putRowFile } from "./vaultFiles.ts";
import { type DeviceIdentity, trustOf } from "./trust.ts";
import {
  admitDevice,
  type DeviceRow,
  deviceRows,
  revokeDevice,
  vaultFloors,
} from "./vaultDevices.ts";
import { isAccessDenied, type VaultHealth } from "./vaultHealth.ts";
import { VaultCloseError } from "./vaultCloseError.ts";
import {
  type LoadedBoard,
  MAX_UNSAVED_BYTES,
  type UnsavedChanges,
  WATCH_BEFORE_SAVE_MS,
} from "./vaultServiceTypes.ts";
import { VaultServiceBoards } from "./vaultServiceBoards.ts";

/**
 * A vault open in the vault I/O worker.
 */
export class VaultService extends VaultServiceBoards {
  /**
   * Opens the vault in `folder` as this device's `replica`, or with `create`, makes a new
   * vault there first.
   */
  static async start(
    folder: string,
    replica: string,
    create: boolean,
    journal: string | null = null,
    key: Uint8Array | null = null,
    id: string | null = null,
    device: DeviceIdentity | null = null,
  ): Promise<VaultService> {
    if (!ID_PATTERN.test(replica)) {
      throw new ArgumentError({
        code: "vault.bad-id",
        message: "a replica id is a 26-character vault id",
      });
    }
    // An encrypted vault takes its key from the core, which reads it from the key store; a new
    // vault is made encrypted only when a key is given (#1483).
    // With this device's key the vault's storage carries its trust: every chunk this device writes
    // is signed, and every chunk and snapshot it reads is checked against the ledger (ADR-0404).
    if (device !== null && device.replica !== replica) {
      throw new ArgumentError({
        code: "vault.bad-id",
        message: "the device's key belongs to another replica",
      });
    }
    const { opened, tree } = create
      ? await createVaultWithTree(folder, key, id, device, replica)
      : await openVaultWithTree(folder, key, device, replica);
    const service = new VaultService(opened, replica, tree, journal);
    if (opened.manifest.encryption !== null && key !== null) {
      service.namer = new SwitchingBlobNamer(await keyedBlobNamer(key));
    }
    // A tree shut to writes, or a vault this build only reads, is left exactly as it is.
    if (service.treeStore.refusal === null) await service.fileTopLevelBoards();
    // A new vault makes its asset registry (ADR-0435) behind the answer (ADR-0434 §19).
    if (create) service.assets().catch((error: unknown) => logFailure(error, "vault-worker"));
    // What a crash left half written beside a thread's journal goes; one the disk refuses stays.
    await service.threadJournal?.prune().catch((error) =>
      loggedFallback(error, undefined, "vault-worker", ...FILE_SYSTEM_ERRORS)
    );
    if (service.journal !== null) {
      // A journal for a board removed since is left from before; it is cleared. The thread
      // journals' folder is not a board's journal, and pruning leaves folders alone.
      const boards = service.entries().flatMap((entry) =>
        entry.documentId === null ? [] : [entry.documentId]
      );
      // A content document is in no tree: its journal is kept while its folder is there.
      const documents = await documentFolders(opened.storage);
      // With the folders not known, nothing says which journals are left from before: all stay.
      if (documents !== null) {
        // A journals folder the disk refuses is left as it is; anything else is logged.
        await service.journal.prune(new Set([...boards, ...documents])).catch((error) =>
          loggedFallback(error, undefined, "vault-worker", ...FILE_SYSTEM_ERRORS)
        );
      }
    }
    return service;
  }

  /**
   * Keeps changes made in threads in the vault's thread index, all or none, and saves them
   * after a short pause (ADR-0053).
   */
  async recordThreads(records: readonly ThreadRecord[]): Promise<void> {
    await this.threads.record(records);
  }

  /**
   * The threads that changed `board` (every thread, with null), the latest first, from the
   * vault's thread index.
   */
  async listThreads(board: string | null, limit?: number): Promise<ThreadSummary[]> {
    return await this.threads.list(board, limit);
  }

  /**
   * One thread as the vault's thread index holds it, or null when it holds none.
   */
  async getThread(thread: string): Promise<ThreadSummary | null> {
    return await this.threads.get(thread);
  }

  /**
   * Records that someone accepted or discarded `thread`'s work at `at` (ADR-0058), and answers
   * the thread as it now stands; it is saved after a short pause.
   */
  async decideThread(
    thread: string,
    decision: ThreadDecision,
    at: number,
  ): Promise<ThreadSummary> {
    return await this.threads.decide(thread, decision, at);
  }

  /**
   * Keeps `message` in thread `thread`'s messages, cleaned, and answers it as kept; it is saved
   * after a short pause (ADR-0056).
   */
  async postMessage(thread: string, message: ThreadMessageView): Promise<ThreadMessageView> {
    return await this.messages.post(thread, message);
  }

  /**
   * A page of thread `thread`'s messages, oldest first: the latest, or those just before the
   * message `before`.
   */
  async readMessages(
    thread: string,
    before: string | null,
    limit: number,
  ): Promise<ThreadPageView> {
    return await this.messages.read(thread, before, limit);
  }

  /**
   * The vault's devices: those its ledger admits, then those waiting for an owner (ADR-0404).
   */
  devices(): DeviceRow[] {
    return deviceRows(this.storage, this.replica);
  }

  /**
   * The plugin floors that count in the vault's ledger with their windows, this device's own floors
   * raised and every floor acknowledged first (ADR-0408 §1 and §4).
   */
  async floors(): ReturnType<typeof vaultFloors> {
    return await vaultFloors(this.storage, this.held);
  }

  /**
   * Admits a waiting device: an owner's signed decision. Answers the devices.
   */
  async admitDevice(replica: string, role: "owner" | "member"): Promise<DeviceRow[]> {
    await admitDevice(this.storage, replica, role);
    return this.devices();
  }

  /**
   * Revokes a device at its last chunk this device accepted. Answers the devices.
   */
  async revokeDevice(replica: string): Promise<DeviceRow[]> {
    const loaded = [...this.boards.values()].map((board) => board.store);
    await revokeDevice(this.storage, replica, [this.treeStore, ...loaded]);
    return this.devices();
  }

  /**
   * Whether saves are going through, the crash journals' included, and the files skipped as
   * damaged in the tree, the thread index, the threads' messages and the boards opened so far,
   * with the batches from the board worker that could not be taken in.
   */
  health(): VaultHealth {
    // A journal that cannot be written leaves the half second before each save unprotected,
    // though the chunks still save (#480, and #829 for the threads' journal).
    const journal = this.journal?.problem ?? this.threadJournal?.problem ?? null;
    const refusedSave = [...this.failing.values()][0] ?? this.threads.saveProblem ??
      this.messages.saveProblem ?? null;
    const problem = refusedSave ?? journalProblem(journal);
    const stores = [this.treeStore, ...[...this.boards.values()].map((loaded) => loaded.store)];
    const loaded = [...this.boards];
    const skipped = [
      ...stores.flatMap((store) => store.skipped),
      ...loaded.flatMap(([board, open]) =>
        open.store.unreadable === null
          ? []
          : [{ path: boardFolder(board), problem: "unreadable_schema" }]
      ),
      ...(this.treeStore.unreadable === null
        ? []
        : [{ path: TREE_FOLDER, problem: "unreadable_schema" }]),
      ...(this.threads.unreadable ? [{ path: THREADS_FOLDER, problem: "unreadable_schema" }] : []),
      ...this.messages.unreadableThreads.map((thread) => ({
        path: boardFolder(thread),
        problem: "unreadable_schema",
      })),
      ...this.threads.skipped,
      ...this.messages.skipped,
      ...this.refused.values(),
      ...this.replaced.values(),
      ...(trustOf(this.storage)?.ledger.problems ?? []),
    ];
    // Only a save the vault's folder refused says the vault is refused. A journal is in the app's own
    // folder, and another program holding that file is answered in the same words. Taking edits stops
    // where a vault is refused, and with no edit nothing would ever write the journal again.
    const denied = refusedSave !== null && isAccessDenied(refusedSave);
    const newerThreads = this.messages.newerThreads;
    const trust = trustOf(this.storage);
    const gaps = [this.journal?.gaps, this.threadJournal?.gaps];
    const unread = this.lackingPorts.size > 0 ||
      gaps.some((each) => (each?.unreadNames.length ?? 0) > 0);
    return {
      ...(trust !== null && !trust.admitted ? { waitingForAdmission: true } : {}),
      saveProblem: problem,
      diskFull: problem !== null && isDiskFull(problem),
      skipped,
      reach: this.reach === "ok" && denied ? "denied" : this.reach,
      newerBoards: loaded.filter(([, open]) => open.store.refusal !== null).map(([board]) => board),
      reopen: [...this.reopen],
      // Named only while true, so a vault with nothing wrong reads as it always did.
      ...(this.treeStore.refusal !== null ? { newerTree: true } : {}),
      ...(this.newer ? { newerVault: true } : {}),
      ...(unread ? { journalUnread: true } : {}),
      ...(this.threads.newer ? { newerThreadIndex: true } : {}),
      ...(newerThreads.length > 0 ? { newerThreads } : {}),
    };
  }

  /**
   * Looks at the vault folder again (moved, gone, or refused), then answers the health.
   */
  override async check(): Promise<VaultHealth> {
    this.reach = await this.storage.reach();
    if (this.reach === "ok") {
      await this.watchBoards();
      await this.watchDocuments();
      await this.readJournalsAgain();
    }
    return this.health();
  }

  /**
   * Reads again each crash journal that could not be read as its board or content document opened,
   * and has each open board take in what was read. A content document has it the next time it opens
   * (#4392), since this worker keeps no copy of one.
   */
  protected async readJournalsAgain(): Promise<void> {
    for (const name of this.journal?.gaps.unreadNames ?? []) await this.journal?.readAgain(name);
    for (const name of this.journal?.gaps.lateNames ?? []) this.takeInLate(name);
  }

  /**
   * Looks at the other devices' files of the vault tree, the thread index and the open threads,
   * so a sync that migrated one of them is noticed within one health check (ADR-0308).
   */
  protected async watchDocuments(): Promise<void> {
    await this.treeLook.look(this.treeStore);
    await this.threads.check();
    await this.messages.check();
    await (await this.assetsOpening)?.refresh();
  }

  /**
   * Throws when the vault tree may not be written: another device updated it past what this build
   * reads (ADR-0308). The tree's files are listed again first when the last look is older than a
   * second, so a tree that arrived since is seen before this device edits it. Called before an
   * edit changes anything, so a refused edit leaves nothing behind in memory.
   */
  async assertTreeWritable(): Promise<void> {
    await this.treeLook.look(this.treeStore, WATCH_BEFORE_SAVE_MS);
    const refusal = this.treeStore.refusal;
    if (refusal !== null) throw refusal;
  }

  /**
   * Looks at the other devices' files of every loaded board that is not being let go, one after
   * the other, so a sync that migrated a board is noticed within one health check (ADR-0304).
   */
  protected async watchBoards(): Promise<void> {
    for (const [board, loaded] of [...this.boards]) {
      if (this.boards.get(board) === loaded && !this.unloading.has(board)) {
        await this.watch(board, loaded);
      }
    }
  }

  /**
   * Looks at the other devices' files of a loaded board, sharing a look already under way.
   */
  protected override watch(board: string, loaded: LoadedBoard): Promise<void> {
    const running = this.watching.get(board);
    if (running !== undefined) return running;
    const look = this.look(board, loaded).finally(() => this.watching.delete(board));
    this.watching.set(board, look);
    return look;
  }

  /**
   * One look: when the other devices' files are not the ones last seen, the board's schema is
   * read again. A folder that cannot be read now is looked at again next time; the vault's reach
   * says why.
   */
  protected async look(board: string, loaded: LoadedBoard): Promise<void> {
    loaded.looked = performance.now();
    // A device admitted or revoked since the last look changes which chunks count, so every
    // loaded board is read again (ADR-0404 section 4).
    if (await trustOf(this.storage)?.refresh() === true) {
      for (const open of this.boards.values()) open.seen = "";
    }
    try {
      const stamp = await othersStamp(this.storage, boardFolder(board), this.replica);
      if (stamp === loaded.seen) return;
      const found = await loaded.store.checkSchema();
      // A board holding a change back for a missing document looks again at the next check (ADR-0444).
      loaded.seen = loaded.store.waiting.length > 0 ? "" : stamp;
      if (found === "returned") this.reopen.add(board);
      if (found === "refused") this.reopen.delete(board);
    } catch (error) {
      // Looked at again at the next health check or save; why it failed now is logged.
      logError(toNotoriousError(error, "vault-worker"));
    }
  }

  /**
   * Every edit not yet saved, the tree's first, so the same vault opened at its new place can
   * take them in (Locate on "Can't reach My vault").
   */
  unsaved(): UnsavedChanges[] {
    const changes: UnsavedChanges[] = [];
    const tree = this.treeStore.unsaved();
    if (tree !== null) changes.push({ board: null, update: tree });
    for (const [board, loaded] of this.boards) {
      const update = loaded.store.unsaved();
      if (update !== null) changes.push({ board, update });
    }
    return changes;
  }

  /**
   * Stores a picture's original file once by its bytes (ADR-0117), after reading its header.
   */
  async putImage(bytes: Uint8Array): Promise<ImageAsset> {
    return await putImageFile(await this.assets(), bytes, (aside) => this.setAside(aside));
  }

  /**
   * A picture's original file by its blob name, checked against the name again.
   */
  async getImage(asset: string): Promise<Uint8Array> {
    return await getImageFile(this, asset);
  }

  /**
   * Stores a file a table's row is given once by its bytes (#1411), after reading its kind again.
   */
  async putFile(bytes: Uint8Array, name: string): Promise<RowFile> {
    return await putRowFile(await this.assets(), bytes, name, (aside) => this.setAside(aside));
  }

  /**
   * A row's file by its blob name, checked against the name again (vaultFiles.ts).
   */
  async getFile(asset: string): Promise<Uint8Array> {
    return await getRowFile(this, asset);
  }

  /**
   * Notes a damaged blob's copy set aside, for the vault's health.
   */
  protected setAside(aside: string): void {
    this.replaced.set(aside, { path: aside, problem: "replaced_damaged_blob" });
  }

  /**
   * The asset registry, opened once; an opening that failed (a disk that was not there) is
   * tried again on the next ask (ADR-0435).
   */
  async assets(): Promise<VaultAssets> {
    const opening = this.assetsOpening ??
      VaultAssets.open(this.storage, this.replica, this.namer, this.compaction);
    this.assetsOpening = opening;
    return await opening.catch((error: unknown) => {
      if (this.assetsOpening === opening) this.assetsOpening = null;
      throw error;
    });
  }

  /**
   * Takes in edits carried from this vault at its old place, and saves them here.
   */
  async merge(change: UnsavedChanges): Promise<void> {
    if (change.update.byteLength > MAX_UNSAVED_BYTES) {
      throw new LimitExceededError({
        code: "vault.too-large",
        message: "the changes are too large",
        context: { bytes: change.update.byteLength },
      });
    }
    if (change.board === null) {
      this.treeStore.document.import(change.update);
      await this.saveTree(null);
      return;
    }
    await this.loadBoard(change.board);
    const loaded = this.boards.get(change.board);
    if (loaded === undefined) return;
    // Carried edits are not taken into a board that is shut to writes: they would only wait.
    if (loaded.store.refusal !== null) throw loaded.store.refusal;
    loaded.store.document.import(change.update);
    await this.flush(change.board);
  }

  /**
   * Where the vault stands on being encrypted: "encrypted" once every file is sealed, "converting"
   * while some are not, and "plain" otherwise.
   */
  encryptionState(): "plain" | "converting" | "encrypted" {
    if (this.manifest.encryption !== null) return "encrypted";
    return this.convertible?.mode === "converting" ? "converting" : "plain";
  }

  /**
   * Starts turning the vault encrypted with the 32-byte `keyBytes`, or carries on a conversion
   * begun before, and answers how many files there are to look at (ADR-0340). The manifest the
   * vault will have is written beside the old one first, so the vault is known to be converting
   * from here on; nothing is sealed until `stepEncryption` runs. Refused by name when the vault is
   * encrypted already, or the key is not the one a conversion under way began with.
   */
  async beginEncryption(keyBytes: Uint8Array): Promise<ConversionProgress> {
    const convertible = this.convertible;
    if (this.manifest.encryption !== null || convertible === null) {
      const why = this.newer ? "this vault is open read-only" : "this vault is encrypted already";
      throw new VaultEncryptionError("already_encrypted", why);
    }
    const key = await filesKeyOf(keyBytes);
    if (this.conversion === null) {
      const { id, createdAt, ledger } = this.manifest;
      const fields = { format: VAULT_FORMAT_VERSION, id, createdAt, ledger, mac: null };
      const staged = await signedManifest({ ...fields, encryption: encryptionOf(key) }, keyBytes);
      const names = await conversionNames(this.namer, keyBytes, () => this.assets());
      this.conversion = await Conversion.begin(convertible, key, manifestText(staged), names);
    }
    return this.conversion.progress;
  }

  /**
   * Seals files for a short while and answers how far the conversion has got. When the last file
   * is sealed the manifest is swapped in and the vault is an encrypted one.
   */
  async stepEncryption(limit: number): Promise<ConversionProgress> {
    const conversion = this.conversion;
    if (conversion === null) {
      throw new VaultEncryptionError("not_begun", "this vault is not being encrypted");
    }
    const progress = await conversion.step(limit);
    if (progress.finished) {
      this.manifest = parseManifest(await readText(this.storage, MANIFEST_FILE));
      this.conversion = null;
    }
    return progress;
  }

  /**
   * Saves the thread index's, the threads' and every board's pending changes, lets the boards
   * go, and compacts each of them and the tree before it answers. Every save is tried on its
   * own, whatever the ones before it did: a failed one is kept in the vault's health, and
   * `close` rejects with the list only after trying them all (#1117). A board still opening is not
   * waited for, however slow its drive, and is not opened (`load`).
   */
  async close(): Promise<void> {
    this.closes++;
    const failures: string[] = [];
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (error) {
        failures.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    // Step 1: the thread index and the messages, each on its own.
    await attempt("the thread index", () => this.threads.flush());
    await attempt("the threads' messages", () => this.messages.flush());
    await attempt("the asset registry", async () => {
      // An opening still under way is waited for, so nothing is written after the vault has
      // closed. One the disk refused (a vault moved while it ran) never gave a registry, so it
      // holds nothing to save and is no failed save: whoever asked for the registry was given
      // that failure, and the vault's start logged it (#4008). Any other failure still counts.
      const assets = await this.assetsOpening?.catch((error: unknown) =>
        fallbackWhenExpected(error, null, ...FILE_SYSTEM_ERRORS)
      );
      await assets?.flush();
    });
    // Step 2: every board, with no timer left to fire after the vault has closed.
    for (const [board, loaded] of this.boards) {
      this.stopTimer(loaded);
      await attempt(`board ${board}`, async () => {
        await this.save(board, loaded);
        this.stopTimer(loaded);
        // Saved: let it go and compact it. A board that failed stays loaded with its changes,
        // so the health, `unsaved` and `retrySaves` still see them.
        this.boards.delete(board);
        void this.journal?.release(board);
        this.reopen.delete(board);
        this.compaction.queue(loaded.store, this.retention(), true);
      });
    }
    // The tree is written to until the vault closes, so it is compacted last.
    this.compaction.queue(this.treeStore);
    await this.compaction.settled();
    if (failures.length > 0) throw new VaultCloseError(failures);
  }
}
