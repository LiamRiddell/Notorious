/**
 * @module
 * One document's folder in a vault (docs/architecture/vault-format.md):
 *
 * ```
 * docs/<id>/doc.json                    kind and format, written once
 * docs/<id>/changes/<replica>/000001.chg  write-once chunks, one writer per folder
 * docs/<id>/snapshots/<sha256>.snap     compacted state, named by its content hash
 * ```
 *
 * The vault tree uses the same layout under `tree/`. Opening reads the snapshot that covers
 * the most chunks, then every other snapshot holding changes it lacks, then every chunk the
 * snapshots do not hold (ADR-0169). A damaged or half-synced file is skipped and
 * reported, never fatal: the rest of the document opens, and the file is read again next time
 * (a sync still in progress finishes). This device only ever writes into its own replica
 * folder, and never replaces a file.
 */
import { FormatError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  CONTENT_NAME_PATTERN,
  CrdtDocument,
  CrdtError,
  type CrdtSlice,
  type FamilyName,
  isPeerOf,
  liveSchemaOf,
  migrateFamily,
} from "@notorious/model";
import { fieldsOf, type Infer, oneOf, optional, text } from "@notorious/validation";
import { FORMAT, readFormatFile } from "./formatFile.ts";
import { ID_PATTERN } from "./ids.ts";
import {
  chunkName,
  type ChunkWriting,
  type Coverage,
  encodeChunk,
  encodeSnapshot,
  type InventoryEntry,
  MAX_CHUNK_PAYLOAD,
  sha256Hex,
  VaultFileError,
} from "./files.ts";
import {
  type ChunkBlob,
  collectChunks,
  contiguousCoverage,
  coveredButLacking,
  importChunks,
  importSnapshots,
  manifestConflict,
  type ReadSnapshot,
  readSnapshots,
  type SkippedFile,
} from "./documentFiles.ts";
import { gateChunks, gateSnapshots } from "./chunkGate.ts";
import { verdictsOf } from "./snapshotVerdicts.ts";
import { buildState } from "./rebuildFiles.ts";
import {
  aboveCoverage,
  chunkPath,
  copyOfHeld,
  mergeHeld,
  readNewFiles,
  schemaProblemOf,
  snapshotsHeld,
  takeInChunks,
  type TakenFiles,
} from "./incrementalTakeIn.ts";
import type { WaitingChunk } from "./dependencyGate.ts";
import { type Rebuild, rebuildHere } from "./compactionSupervisor.ts";
import { trustOf, type VaultTrust } from "./trust.ts";
import { MOST_PASSED_OVER, ownChunkHeld } from "./ownChunkHeld.ts";
import { latestSeen, writeSeen } from "./seen.ts";
import {
  createText,
  StorageExistsError,
  StorageMissingError,
  type VaultStorage,
} from "@notorious/storage";
import { FILE_SYSTEM_ERRORS } from "./fileFailures.ts";
import { isReadOnlyStorage } from "./readOnlyStorage.ts";

/**
 * The document kinds a vault holds.
 */
export const DOCUMENT_KINDS = [
  "board",
  "tree",
  "threads",
  "thread",
  "content",
  "assets",
] as const;
/**
 * A document's kind.
 */
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/**
 * The migration family a document of each kind belongs to (ADR-0305). A content document has none:
 * its envelope and its type's data versions are read by the model's content layer (ADR-0406).
 */
const FAMILY_OF_KIND: Readonly<Record<(typeof DOCUMENT_KINDS)[number], FamilyName | null>> = {
  board: "board",
  tree: "tree",
  threads: "threadIndex",
  thread: "threadMessages",
  content: null,
  // The asset registry reads its own schema as it opens (ADR-0435).
  assets: null,
};

/**
 * What a look at the other devices' changes found for a document (ADR-0304, ADR-0308): it is as it
 * was, it is shut to this build's writes, or it was shut and is readable again.
 */
export type SchemaWatch = "ok" | "refused" | "returned";

/**
 * The doc.json format this build reads and writes.
 */
export const DOCUMENT_FORMAT = 1;

/**
 * What `doc.json` holds.
 */
export type DocumentManifest = Infer<typeof DOCUMENT_MANIFEST>;

export { compareSnapshots, listChunkNumbers, type SkippedFile } from "./documentFiles.ts";

/**
 * Why a document could not be opened or saved.
 */
export type DocumentProblem = "not_a_document" | "bad_manifest" | "newer_format" | "bad_id";

/**
 * A document that could not be opened or saved, with the reason.
 */
export class DocumentError extends FormatError {
  readonly problem: DocumentProblem;

  constructor(
    problem: DocumentProblem,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super({
      code: "vault.document-unreadable",
      message,
      context: { problem },
      cause: options.cause,
    });
    this.name = "DocumentError";
    this.problem = problem;
  }
}

/**
 * The folder of a board document.
 */
export function boardFolder(documentId: string): string {
  if (typeof documentId !== "string" || !ID_PATTERN.test(documentId)) {
    throw new DocumentError("bad_id", "a document id is a 26-character vault id");
  }
  return `docs/${documentId}`;
}

/**
 * Why a `doc.json` is refused for its type.
 */
const NAMES_A_TYPE = "only a content document names a type, and it must name one";

/**
 * The folder of the vault tree.
 */
export const TREE_FOLDER = "tree";

/**
 * The folder of the vault's thread index, made the first time a thread is recorded.
 */
export const THREADS_FOLDER = "threads";

/**
 * What `doc.json` holds. Fields a newer build adds are left unread.
 */
const DOCUMENT_MANIFEST = fieldsOf({
  kind: oneOf(
    DOCUMENT_KINDS,
    undefined,
    "must be a kind this build knows (board, tree, threads, thread, content or assets)",
  ),
  format: FORMAT,
  // A content document's type (ADR-0404 §2): the authority for which plugin reads it.
  type: optional(text({ max: 32, pattern: CONTENT_NAME_PATTERN, description: "A content type" })),
});

/**
 * Reads and checks the text of a `doc.json`.
 */
function parseDocumentManifest(text: string): DocumentManifest {
  const read = readFormatFile(text, "doc.json", DOCUMENT_MANIFEST, DOCUMENT_FORMAT);
  if (read.ok) {
    // A content document names its type, and only a content document names one.
    if ((read.value.kind === "content") !== (read.value.type !== undefined)) {
      throw new DocumentError("bad_manifest", NAMES_A_TYPE);
    }
    return read.value;
  }
  if (read.problem === "newer_format") {
    throw new DocumentError(
      "newer_format",
      `this document uses format ${read.format}, made by a newer Notorious; this version reads up to ${DOCUMENT_FORMAT}`,
    );
  }
  throw new DocumentError("bad_manifest", read.message);
}

/**
 * An open document: its CRDT state, and where this replica writes next.
 */
export class DocumentStore {
  readonly storage: VaultStorage;
  readonly folder: string;
  readonly replica: string;
  readonly manifest: DocumentManifest;
  readonly document: CrdtDocument;
  /**
   * Files skipped while opening.
   */
  readonly skipped: readonly SkippedFile[];
  /**
   * The most one chunk's payload holds; a larger batch of edits is split across chunks.
   */
  readonly #chunkLimit: number;
  #nextChunk: number;
  #saved: Uint8Array | null;
  #withdrawing: readonly number[] = [];
  /**
   * The save under way, or the last one, which the next save waits for.
   */
  #saving: Promise<unknown> = Promise.resolve();
  /**
   * Set once a refresh finds the board newer than this build reads (ADR-0303).
   */
  #refusal: DocumentError | null = null;
  /**
   * Set for every document of a vault this build only reads (a newer format, ADR-0408): it is
   * shut to writes from the moment it opens, and no look at the files ever opens it again.
   */
  readonly #readOnly: DocumentError | null;
  /**
   * Set once a refresh finds a board whose schema this build cannot read at all (not a number, or
   * no step leads from it); the board carries on as it was and the vault lists the file.
   */
  #unreadable: DocumentError | null = null;
  /**
   * Chunks known to be in the document, per replica: 1 to n, with no gap.
   */
  readonly #contiguous: Map<string, number>;
  /**
   * `skipped`, which a refresh adds a doc.json conflict to.
   */
  readonly #skippedList: SkippedFile[];
  /**
   * The SHA-256 of the `doc.json` this store opened with, which every chunk it writes vouches for.
   */
  readonly #manifestHash: string;
  /**
   * The newest snapshot this store wrote or found and signed, vouched for by the chunks after it.
   */
  #snapshotVouched: InventoryEntry | null = null;
  /**
   * The chunks and snapshots of other devices a board holds back until the documents their links
   * name are here.
   */
  #waiting: readonly WaitingChunk[] = [];
  #taken = 0;
  /**
   * The files this document has taken in, so a look reads only the others (ADR-0600). Its
   * `coverage` is `#contiguous`.
   */
  readonly #held: TakenFiles;

  private constructor(
    storage: VaultStorage,
    folder: string,
    replica: string,
    manifest: DocumentManifest,
    document: CrdtDocument,
    skipped: SkippedFile[],
    nextChunk: number,
    contiguous: Map<string, number>,
    chunkLimit: number,
    manifestHash: string,
  ) {
    this.storage = storage;
    this.folder = folder;
    this.replica = replica;
    this.manifest = manifest;
    this.document = document;
    this.skipped = skipped;
    this.#skippedList = skipped;
    this.#nextChunk = nextChunk;
    this.#saved = document.version();
    this.#contiguous = contiguous;
    this.#held = { coverage: contiguous, chunksAbove: new Set(), knownSnapshots: new Set() };
    this.#chunkLimit = chunkLimit;
    this.#manifestHash = manifestHash;
    this.#readOnly = isReadOnlyStorage(storage)
      ? new DocumentError("newer_format", "this vault was made by a newer Notorious")
      : null;
  }

  /**
   * Creates the document folder with its `doc.json`. The tree's manifest has no id or time in
   * it, so two devices that create it at once write the same bytes.
   */
  static async create(
    storage: VaultStorage,
    folder: string,
    kind: DocumentKind,
    type?: string,
  ): Promise<void> {
    const typed = type !== undefined && CONTENT_NAME_PATTERN.test(type);
    if ((kind === "content") !== typed || (type !== undefined && !typed)) {
      throw new DocumentError("bad_manifest", NAMES_A_TYPE);
    }
    const fields = type === undefined
      ? { kind, format: DOCUMENT_FORMAT }
      : { kind, format: DOCUMENT_FORMAT, type };
    const manifest = JSON.stringify(fields) + "\n";
    try {
      await createText(storage, `${folder}/doc.json`, manifest);
    } catch (error) {
      if (!(error instanceof StorageExistsError)) throw error;
    }
  }

  /**
   * Starts a document that is not on disk yet as the store `create` then `open` would give for it,
   * without reading anything back, and begins writing its `doc.json`: the store is usable at once
   * and `written` settles when the file is down. A new vault writes its tree's `doc.json` and first
   * chunk side by side (ADR-0502); the chunk vouches for the hash of this same text.
   */
  static async startNew(
    storage: VaultStorage,
    folder: string,
    kind: "tree" | "board",
    replica: string,
  ): Promise<{ store: DocumentStore; written: Promise<void> }> {
    if (typeof replica !== "string" || !ID_PATTERN.test(replica)) {
      throw new DocumentError("bad_id", "a replica id is a 26-character vault id");
    }
    const trust = trustOf(storage);
    if (trust !== null && trust.replica !== replica) {
      throw new DocumentError(
        "bad_id",
        "a vault opened for this device writes as this device only",
      );
    }
    // The same text `create` writes, so a device that opens the folder reads what it would have.
    const text = JSON.stringify({ kind, format: DOCUMENT_FORMAT }) + "\n";
    const store = new DocumentStore(
      storage,
      folder,
      replica,
      parseDocumentManifest(text),
      CrdtDocument.create(replica),
      [],
      1,
      new Map(),
      MAX_CHUNK_PAYLOAD,
      await sha256Hex(new TextEncoder().encode(text)),
    );
    const written = createText(storage, `${folder}/doc.json`, text).catch((error: unknown) => {
      if (!(error instanceof StorageExistsError)) throw error;
    });
    return { store, written };
  }

  /**
   * Opens a document as `replica`, reading the best snapshot, every other snapshot holding
   * changes it lacks, and every chunk none of them holds. `chunkLimit` is the most a chunk's
   * payload holds (the format's limit, unless a test makes it smaller). Chunks and snapshots whose
   * paths are in `exclude` are not read.
   */
  static async open(
    storage: VaultStorage,
    folder: string,
    replica: string,
    chunkLimit: number = MAX_CHUNK_PAYLOAD,
    exclude: ReadonlySet<string> = new Set(),
  ): Promise<DocumentStore> {
    if (typeof replica !== "string" || !ID_PATTERN.test(replica)) {
      throw new DocumentError("bad_id", "a replica id is a 26-character vault id");
    }
    const trust = trustOf(storage);
    if (trust !== null && trust.replica !== replica) {
      throw new DocumentError(
        "bad_id",
        "a vault opened for this device writes as this device only",
      );
    }
    const { manifest, sha256 } = await readManifest(storage, folder);
    const skipped: SkippedFile[] = [];
    // The document's own changes carry this replica's tag, so its chunks hold only its own.
    const document = CrdtDocument.create(replica);

    // Start from the snapshots, then read the chunks they do not hold (ADR-0169).
    // A board's snapshot from another device waits for the documents its changes name (#2254).
    const snapshots = await readSnapshots(storage, folder, skipped, exclude);
    const kind = manifest.kind;
    const gatedSnapshots = await gateSnapshots(kind, storage, folder, snapshots, skipped);
    const { covered } = importSnapshots(document, folder, gatedSnapshots.admitted, skipped);
    const found = await collectChunks(storage, folder, replica, covered, skipped, exclude);
    const newest: ChunkBlob[] = [];
    const lacking = await coveredButLacking(
      storage,
      folder,
      document,
      found.covered,
      skipped,
      newest,
    );
    // Each replica's newest chunk read here vouches for the doc.json it holds (ADR-0444).
    const conflict = manifestConflict(folder, sha256, [...newest, ...found.chunks]);
    if (conflict !== null) skipped.push(conflict);
    // A board waits for documents its changes name (ADR-0444); the registry refuses a flood (#1664).
    const incoming = [...lacking, ...found.chunks];
    const gated = await gateChunks(kind, storage, folder, replica, document, incoming, skipped);
    const imported = importChunks(document, folder, gated.admitted, skipped);
    const contiguous = contiguousCoverage(document, covered, imported);
    // Compaction removes this replica's chunks a snapshot holds, so the next number also
    // counts past what the snapshot says this replica wrote, never reusing one.
    const ownLast = Math.max(found.ownLast, covered.get(replica) ?? 0);
    const store = new DocumentStore(
      storage,
      folder,
      replica,
      manifest,
      document,
      skipped,
      ownLast + 1,
      contiguous,
      chunkLimit,
      sha256,
    );
    store.#waiting = [...gatedSnapshots.waiting, ...gated.waiting];
    store.#rememberFiles(gatedSnapshots.admitted, imported);
    return store;
  }

  /**
   * Remembers the snapshots read and the chunks imported beyond a gap, so a later look reads
   * neither again.
   */
  #rememberFiles(snapshots: readonly ReadSnapshot[], imported: readonly ChunkBlob[]): void {
    const refused = new Set(this.skipped.map((file) => file.path));
    for (const snapshot of snapshots) {
      if (!refused.has(`${this.folder}/snapshots/${snapshot.name}`)) {
        this.#held.knownSnapshots.add(snapshot.name);
      }
    }
    for (const path of aboveCoverage(this.folder, imported, this.#contiguous)) {
      this.#held.chunksAbove.add(path);
    }
  }

  /**
   * Names the chunk numbers of this replica the next chunk written withdraws: edits held on the
   * device, rebased into that chunk (ADR-0408 §3, ADR-0449 §4). The chunk's signed header carries
   * them, so peers read the gap as withdrawn.
   */
  withdraw(numbers: readonly number[]): void {
    this.#withdrawing = [...numbers];
  }

  /**
   * True when there are edits not yet saved.
   */
  get dirty(): boolean {
    return this.document.changedSince(this.#saved);
  }

  /**
   * The write-once files of the folder this replica vouches for in every chunk it writes
   * (ADR-0444): the `doc.json` it opened with, and the newest snapshot it wrote.
   */
  get inventory(): readonly InventoryEntry[] {
    const manifest = { name: "doc.json", sha256: this.#manifestHash };
    return this.#snapshotVouched === null ? [manifest] : [manifest, this.#snapshotVouched];
  }

  /**
   * The chunks and snapshots of other devices this board holds back because a document their links
   * name has not reached the version named (ADR-0444, #2254), each with that document. Opening the
   * board again, after the document's files arrive, takes them in. Empty for a document that is not
   * a board.
   */
  get waiting(): readonly WaitingChunk[] {
    return this.#waiting;
  }

  /**
   * The number this replica's next chunk takes, for an appender of chunks cut elsewhere (ADR-0436).
   */
  get nextChunk(): number {
    return this.#nextChunk;
  }

  /**
   * The edits made since the last save, as Loro update bytes, or null when every edit is
   * saved. A vault that cannot be reached hands these to the same vault at its new place.
   */
  unsaved(): Uint8Array | null {
    return this.dirty ? this.document.exportSince(this.#saved) : null;
  }

  /**
   * Writes the edits made since the last save as this replica's next chunk. Returns the
   * chunk's path, or null when there was nothing to save. Saves run one at a time, in the
   * order they were asked for: a save asked for while another is writing (a timed save still
   * on disk when the board closes) waits for it, so two saves never take the same chunk number.
   * A save that fails leaves its edits for the next one.
   */
  save(): Promise<string | null> {
    const refusal = this.refusal;
    if (refusal !== null) return Promise.reject(refusal);
    return this.#queueSave();
  }

  /**
   * Why this replica may no longer write the document, or null while it may (ADR-0303). A board
   * that another device migrated to a schema newer than this build reads is not imported and is
   * not saved over: the person is told to update, and the app shows the board as it opened,
   * read only. Edits made before the news arrived are saved first, so none is lost.
   */
  get refusal(): DocumentError | null {
    return this.#refusal ?? this.#readOnly;
  }

  /**
   * Shuts the document to this replica's writes from the moment it opens: a vault tree a newer
   * Notorious migrated past this build (ADR-0408). Nothing was edited yet, so nothing is saved
   * first; a later look that finds it readable again opens it to writes as ADR-0308 says.
   */
  refuseNewer(message: string): void {
    this.#refusal = new DocumentError("newer_format", message);
  }

  /**
   * Why a refresh set the other devices' board aside without shutting this one, or null: its schema
   * is not a number, or no step leads from it to this build's (ADR-0304).
   */
  get unreadable(): DocumentError | null {
    return this.#unreadable;
  }

  /**
   * Puts a save in line behind the one under way, whatever the document's state.
   */
  #queueSave(): Promise<string | null> {
    // The chain only orders the saves: it never rejects, and each save's failure is its caller's.
    const saved = this.#saving.then(() => this.#saveNow());
    this.#saving = Promise.allSettled([saved]);
    return saved;
  }

  /**
   * One save, with no other save under way. Edits too many for one chunk are split across
   * several, numbered in order; each one that is written moves `#saved` and `#nextChunk` on, so
   * a failure partway leaves both pointing just past the last chunk on disk and the next save
   * writes the rest (#1118). Returns the last chunk's path.
   */
  async #saveNow(): Promise<string | null> {
    if (!this.dirty) return null;
    // Step 1: cut the pending edits into updates that each fit a chunk.
    let slices: CrdtSlice[];
    const trust = trustOf(this.storage);
    try {
      slices = trust === null
        ? this.document.exportSlices(this.#saved, this.#chunkLimit)
        : this.#ownSlices(trust);
    } catch (error) {
      if (!(error instanceof CrdtError) || error.problem !== "too_large") throw error;
      // One edit larger than a chunk can never be written; say so by name.
      throw new VaultFileError(
        "too_large",
        `an edit is larger than the ${this.#chunkLimit} bytes a chunk holds, so it cannot be saved`,
      );
    }
    // Step 2: write them in order, moving the books on after each one that reaches the disk.
    let path: string | null = null;
    if (slices.length === 0) this.#saved = this.document.version();
    const writing = {
      folder: this.folder,
      signer: trust?.signChunk ?? null,
      inventory: this.inventory,
    };
    for (const slice of slices) {
      // The first chunk written names the held chunks it takes the place of (ADR-0449 §4).
      const withdrawn = this.#withdrawing;
      const written = await this.#writeChunk(slice.update, { ...writing, withdrawn });
      const { number } = written;
      path = written.path;
      this.#withdrawing = [];
      this.#nextChunk = number + 1;
      this.#saved = slice.version;
      if ((this.#contiguous.get(this.replica) ?? 0) === number - 1) {
        this.#contiguous.set(this.replica, number);
      }
    }
    return path;
  }

  /**
   * Writes `update` as this replica's next chunk and answers where it went. A number already taken
   * by this replica's own whole chunk, whose edits the document holds, is passed over: the disk
   * kept a file it reported as failed, and the pending edits, a superset of it, go in the next
   * number (#3934). Any other file under the number is refused as it always was.
   */
  async #writeChunk(
    update: Uint8Array,
    writing: ChunkWriting,
  ): Promise<{ readonly path: string; readonly number: number }> {
    for (let passed = 0;; passed++) {
      const number = this.#nextChunk;
      const path = `${this.folder}/changes/${this.replica}/${chunkName(number)}`;
      try {
        await this.storage.create(path, await encodeChunk(this.replica, number, update, writing));
        return { path, number };
      } catch (error) {
        const taken = error instanceof StorageExistsError && passed < MOST_PASSED_OVER &&
          await ownChunkHeld(this.storage, this.document, path, { replica: this.replica, number });
        if (!taken) throw error;
        if ((this.#contiguous.get(this.replica) ?? 0) === number - 1) {
          this.#contiguous.set(this.replica, number);
        }
        this.#nextChunk = number + 1;
      }
    }
  }

  /**
   * This replica's own changes since the last save, cut to fit chunks (ADR-0404 §4). The other
   * changes since then came from other devices' chunks and stay in theirs; one that carries no
   * admitted device's tag was made here under a peer id that is not this device's, a bug that is
   * refused by name so no edit is dropped unsaid.
   */
  #ownSlices(trust: VaultTrust): CrdtSlice[] {
    const { slices, others } = this.document.exportOwnSlices(
      this.#saved,
      this.#chunkLimit,
      this.replica,
    );
    const devices = [...trust.ledger.devices.keys()];
    const stray = others.find((peer) => !devices.some((device) => isPeerOf(peer, device)));
    if (stray !== undefined) {
      throw new VaultFileError(
        "foreign_peer",
        "an edit was made under a peer id no device writes with",
      );
    }
    return slices;
  }

  /**
   * How many times what other devices wrote was taken in and changed this document.
   */
  get takenCount(): number {
    return this.#taken;
  }

  /**
   * Imports the chunks other replicas have written since this document was opened (the files
   * a sync brought in). Returns how many were read.
   */
  async refresh(): Promise<number> {
    const fresh = await this.#incoming();
    return fresh === null ? 0 : this.#takeIn(fresh);
  }

  /**
   * Looks at what the other devices have written without taking any of it in, and says what the
   * board may do now (ADR-0304). `refused` is a board another device migrated to a schema newer
   * than this build reads: the edits already made are saved first, then nothing more is written.
   * `returned` is a refused board that is readable again (the newer chunks are gone, or a lower
   * number won a merge): writes are allowed again, and whoever holds the board opens it afresh
   * from the files, which takes in the other devices' changes and migrates it again. `ok` is any
   * other board, left exactly as it was. With `takeIn`, a readable document also takes in what the
   * other devices wrote, from the same read of the files (the vault tree, which the vault worker
   * alone holds, so a setting another device changed shows while the vault is open, #2290).
   */
  async checkSchema(takeIn: boolean = false): Promise<SchemaWatch> {
    if (this.#readOnly !== null) return "refused";
    if (takeIn && this.#refusal === null && this.#unreadable === null) {
      // Only what the other devices wrote since the last look is read (ADR-0600); a look that
      // finds a snapshot holding what the document lacks reads the whole folder, below.
      const answer = this.manifest.kind === "board" ? null : await this.#takeInNew();
      if (answer !== null) return answer;
    }
    const was = this.#refusal !== null;
    const fresh = await this.#incoming();
    if (this.#refusal !== null) return "refused";
    if (!was) {
      if (takeIn && fresh !== null) this.#takeIn(fresh);
      return "ok";
    }
    // The vault tree, the thread index and a thread are held by the vault worker alone, so a
    // document that is readable again takes in what the other devices wrote at once. A board is
    // also held by the board worker, which opens it afresh instead (ADR-0304).
    if (fresh !== null && this.manifest.kind !== "board") this.#takeIn(fresh);
    return "returned";
  }

  /**
   * Takes in the chunks the other devices wrote since the last look, straight into this document,
   * reading nothing it already holds. Answers what `checkSchema` answers, or null when a snapshot
   * holds a change this document lacks, which only a read of the whole folder takes in. A schema
   * this build cannot write, which the new chunks brought, is taken out again at once: the
   * document is rebuilt from the files without them (`#setBack`), so it is as it was.
   */
  async #takeInNew(): Promise<SchemaWatch | null> {
    const found = await readNewFiles(
      this.storage,
      this.folder,
      this.replica,
      this.manifest.kind,
      this.document,
      this.#held,
    );
    const before = this.document.version();
    const held = copyOfHeld(this.#held);
    // Edits made so far are committed first, so none of them depends on what is imported now.
    this.document.commit();
    takeInChunks(this.document, this.folder, found.chunks, this.#held, found.skipped);
    const problem = this.#schemaProblem();
    if (problem !== null) {
      await this.#setBack(held, found.read, problem);
      return this.#refusal === null ? "ok" : "refused";
    }
    this.#settle();
    if (!snapshotsHeld(this.document, found.snapshots)) return null;
    for (const snapshot of found.snapshots) this.#held.knownSnapshots.add(snapshot.name);
    this.#noteConflict(manifestConflict(this.folder, this.#manifestHash, found.read));
    if (this.document.changedSince(before)) this.#taken++;
    return "ok";
  }

  /**
   * Why this build may not write the document as it stands, or null when it may: a newer schema,
   * or one no step leads from. A thread or an index whose changes have not reached the files has
   * nothing to refuse.
   */
  #schemaProblem(): { readonly newer: boolean; readonly message: string } | null {
    const family = FAMILY_OF_KIND[this.manifest.kind];
    return family === null ? null : schemaProblemOf(family, this.document);
  }

  /**
   * Sets the document back to what the files held before a look's chunks, and shuts or sets it
   * aside for `problem` as `#incoming` does. Edits already made are saved first, once, so none
   * is lost.
   */
  async #setBack(
    held: TakenFiles,
    read: readonly ChunkBlob[],
    problem: { readonly newer: boolean; readonly message: string },
  ): Promise<void> {
    // This device's edits not yet saved, taken out of the document before it is set back. They
    // were committed before the look's chunks went in, so they depend on none of them.
    const mine = this.document.exportOwnSlices(this.#saved, this.#chunkLimit, this.replica).slices;
    if (problem.newer) this.#refusal = new DocumentError("newer_format", problem.message);
    else this.#unreadable = new DocumentError("bad_manifest", problem.message);
    const unwanted = new Set(
      read.map((chunk) => chunkPath(this.folder, chunk.replica, chunk.number)),
    );
    const rebuilt = await DocumentStore.open(
      this.storage,
      this.folder,
      this.replica,
      this.#chunkLimit,
      unwanted,
    );
    this.document.replaceWith(rebuilt.document);
    for (const slice of mine) this.document.import(slice.update);
    mergeHeld(this.folder, held, rebuilt.#held);
    this.#held.coverage.clear();
    this.#held.chunksAbove.clear();
    mergeHeld(this.folder, this.#held, held);
    // Saved first, once, so none is lost; a shut document writes nothing more.
    if (mine.length > 0) {
      await this.#queueSave().catch((error) =>
        loggedFallback(error, null, "vault-worker", ...FILE_SYSTEM_ERRORS)
      );
    }
  }

  /**
   * Lists a `doc.json` conflict the files show now, once, with what was skipped at open.
   */
  #noteConflict(conflict: SkippedFile | null): void {
    if (conflict !== null && !this.skipped.some((file) => file.problem === "conflict")) {
      this.#skippedList.push(conflict);
    }
  }

  /**
   * The document as the files hold it now, or null when this build may not take it in: a document
   * another device migrated past this build is refused, and one whose schema cannot be read is
   * set aside as `unreadable`. A readable document clears both.
   */
  async #incoming(): Promise<DocumentStore | null> {
    let fresh: DocumentStore;
    try {
      fresh = await DocumentStore.open(this.storage, this.folder, this.replica);
    } catch (error) {
      if (!(error instanceof DocumentError) || error.problem !== "newer_format") throw error;
      await this.#refuse(error);
      return null;
    }
    // What the files hold back for a missing document is what this board waits on now.
    this.#waiting = fresh.#waiting;
    const family = FAMILY_OF_KIND[this.manifest.kind];
    // A content document's envelope is read by the content layer as it opens the document.
    if (family === null) {
      this.#refusal = null;
      this.#unreadable = null;
      return fresh;
    }
    const live = liveSchemaOf(family, fresh.document);
    // A thread or an index whose changes have not reached the files yet holds no `meta`: there is
    // nothing newer to refuse in it.
    const empty = !live.writable &&
      (live.problem === "not_a_thread" || live.problem === "not_a_thread_index");
    if (live.writable || empty) {
      this.#refusal = null;
      this.#unreadable = null;
      return fresh;
    }
    if (live.newer) {
      await this.#refuse(new DocumentError("newer_format", live.message));
    } else {
      // Nothing is wrong with what this build holds, so it carries on; it just cannot read what
      // the other device wrote, and says so.
      this.#refusal = null;
      this.#unreadable = new DocumentError("bad_manifest", live.message);
    }
    return null;
  }

  /**
   * Shuts the document to this replica's writes for `reason`. The edits already made are saved
   * first, once, so none is lost; a document already shut writes nothing more.
   */
  async #refuse(reason: DocumentError): Promise<void> {
    // A save the disk refuses leaves the edits in the journal; any other failure is logged.
    if (this.refusal === null) {
      await this.#queueSave().catch((error) =>
        loggedFallback(error, null, "vault-worker", ...FILE_SYSTEM_ERRORS)
      );
    }
    this.#refusal = reason;
  }

  /**
   * Takes in what `fresh` holds of the other devices, then migrates a board again if it came back
   * below this build's schema. Returns 1 when the document changed, else 0.
   */
  #takeIn(fresh: DocumentStore): number {
    const before = this.document.version();
    this.document.import(fresh.document.exportSince(null));
    for (const [writer, count] of fresh.#contiguous) {
      if ((this.#contiguous.get(writer) ?? 0) < count) this.#contiguous.set(writer, count);
    }
    // A doc.json conflict the files show now is listed with what was skipped at open.
    this.#noteConflict(fresh.skipped.find((file) => file.problem === "conflict") ?? null);
    mergeHeld(this.folder, this.#held, fresh.#held);
    // A document that came back below this build's schema (an older device's late edits, or a
    // lower number winning a tie) is migrated again; the steps write nothing already written.
    this.#settle();
    const changed = this.document.changedSince(before);
    if (changed) this.#taken++;
    return changed ? 1 : 0;
  }

  /**
   * Migrates the document again after a refresh. One whose schema cannot be migrated is set aside
   * as `unreadable` and left as it was.
   */
  #settle(): void {
    const family = FAMILY_OF_KIND[this.manifest.kind];
    if (family === null) return;
    try {
      migrateFamily(family, this.document);
    } catch (error) {
      const problem: unknown = error instanceof Error ? Reflect.get(error, "problem") : undefined;
      if (typeof problem !== "string" || !(error instanceof Error)) throw error;
      // A thread or an index that holds nothing yet has no `meta` to migrate.
      if (problem === "not_a_thread" || problem === "not_a_thread_index") return;
      if (problem === "newer_schema") {
        this.#refusal = new DocumentError("newer_format", error.message);
      } else {
        this.#unreadable = new DocumentError("bad_manifest", error.message);
      }
    }
  }

  /**
   * Leaves a mark saying what this device has read (#943, ADR-0229), when it has read chunks of
   * another device that its last mark did not count. A device that reads nobody else's chunks
   * writes none, and reading marks writes none, so devices never answer each other without end.
   * Returns whether a mark was written.
   */
  async markSeen(): Promise<boolean> {
    if (this.refusal !== null) return false;
    const read = new Map([...this.#contiguous].filter(([writer]) => writer !== this.replica));
    if (read.size === 0) return false;
    const last = await latestSeen(this.storage, this.folder, this.replica);
    const advanced = [...read].some(([writer, count]) => count > (last?.read.get(writer) ?? 0));
    if (!advanced) return false;
    await writeSeen(this.storage, this.folder, this.replica, read, this.document.version());
    return true;
  }

  /**
   * Which chunks the document holds in full, per replica.
   */
  coverage(): Coverage {
    return new Map(this.#contiguous);
  }

  /**
   * Writes a snapshot of exactly the covered chunks. The state is rebuilt from those chunks
   * alone, so it never includes an edit not yet saved, and two devices covering the same
   * chunks write byte-identical files. With `thin`, the state is handed to it first and the
   * snapshot holds what it answers, when it answers (thinning.ts). `rebuild` does the CRDT work
   * from the files read here: the vault service hands it to a compaction worker of its own
   * (compactionSupervisor.ts, ADR-0414 §6). Returns the snapshot's path, or null when it already
   * exists.
   */
  async compact(
    thin?: (state: Uint8Array) => Promise<Uint8Array | null>,
    rebuild: Rebuild = rebuildHere,
  ): Promise<string | null> {
    await this.save();
    const coverage = this.coverage();
    // A snapshot held for a document that is not here is no part of this document's state.
    const held = new Set(
      this.#waiting.map((file) => file.path.slice(file.path.lastIndexOf("/") + 1)),
    );
    const state = await buildState(this.storage, this.folder, coverage, rebuild, held);
    const thinned = thin === undefined ? null : await thin(state);
    const snapshot = await encodeSnapshot(coverage, thinned ?? state);
    const path = `${this.folder}/snapshots/${snapshot.name}`;
    // Sync providers often skip empty folders, so a folder is made when it is first needed.
    let written = true;
    try {
      await this.storage.create(path, snapshot.bytes);
    } catch (error) {
      if (!(error instanceof StorageExistsError)) throw error;
      written = false;
    }
    // Each device that writes a snapshot, or finds the one it would write, signs it (ADR-0404 §4).
    await trustOf(this.storage)?.signSnapshot(this.folder, snapshot.name);
    // It is built from what this device admitted, so no document it names is missing (#2254).
    if (this.manifest.kind === "board") await verdictsOf(this.storage).clear(snapshot.name);
    // This device wrote it, so a look never reads it as another device's.
    this.#held.knownSnapshots.add(snapshot.name);
    this.#snapshotVouched = {
      name: `snapshots/${snapshot.name}`,
      sha256: snapshot.name.slice(0, 64),
    };
    return written ? path : null;
  }
}

/**
 * Reads and parses a document folder's `doc.json`, refusing a folder that has none.
 */
async function readManifest(
  storage: VaultStorage,
  folder: string,
): Promise<{ manifest: DocumentManifest; sha256: string }> {
  let bytes: Uint8Array;
  try {
    bytes = await storage.read(`${folder}/doc.json`);
  } catch (error) {
    if (error instanceof StorageMissingError) {
      throw new DocumentError("not_a_document", `${folder} has no doc.json`);
    }
    throw error;
  }
  // The bytes' hash is what this replica's chunks vouch for (ADR-0444).
  const manifest = parseDocumentManifest(MANIFEST_DECODER.decode(bytes));
  return { manifest, sha256: await sha256Hex(bytes) };
}

const MANIFEST_DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
