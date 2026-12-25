/**
 * @module
 * Reading a document's files (docs/architecture/vault-format.md): its snapshots, best first, and
 * the chunks they do not hold, each checked before it reaches the CRDT. Over a storage that carries
 * this device's trust (`trust.ts`), a snapshot counts only when an admitted device signed it, and a
 * chunk only when its replica's key signed it, its replica is admitted (and, once revoked, the
 * chunk is before its cut) and every change in it is that replica's own (ADR-0404 §4). Anything
 * refused is named in the skipped list and never stops the rest of the document opening.
 */
import { type ChangeReach, CrdtDocument, CrdtError } from "@notorious/model";
import { StorageMissingError, type VaultStorage } from "@notorious/storage";
import { logFailure } from "@notorious/validation/errorReports";
import { ID_PATTERN } from "./ids.ts";
import {
  chunkName,
  type Coverage,
  decodeSnapshot,
  type InventoryEntry,
  readChunkFile,
  readChunkName,
  readSnapshotSignatureName,
  VaultFileError,
} from "./files.ts";
import { trustOf, type VaultTrust } from "./trust.ts";

/**
 * A file that was skipped while opening, and why.
 */
export interface SkippedFile {
  readonly path: string;
  readonly problem: string;
}

/**
 * A snapshot as the choice between snapshots sees it.
 */
interface SnapshotRank {
  readonly name: string;
  readonly coverage: Coverage;
  readonly thinned: boolean;
}

/**
 * Orders snapshots best first: the one that covers the most chunks, then, between two that
 * cover the same, a thinned one (ADR-0064), so a vault settles on it, then the smaller name, so
 * every device makes the same choice.
 */
export function compareSnapshots(left: SnapshotRank, right: SnapshotRank): number {
  return coverageTotal(right.coverage) - coverageTotal(left.coverage) ||
    Number(right.thinned) - Number(left.thinned) ||
    (left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
}

/**
 * The sum of the chunk counts in a snapshot's coverage.
 */
function coverageTotal(coverage: Coverage): number {
  return [...coverage.values()].reduce((sum, count) => sum + count, 0);
}

/**
 * A readable snapshot with its state, ranked as opening ranks it.
 */
export interface ReadSnapshot extends SnapshotRank {
  readonly state: Uint8Array;
}

/**
 * Every readable snapshot of a document, best first (`compareSnapshots`). Damaged ones, and over a
 * trusted storage ones no admitted device signed, are added to `skipped` when it is given, and
 * left out. A snapshot whose path is in `exclude` is not read, so a device rebasing its edits can
 * open the board as it was before a thinned snapshot (ADR-0491).
 */
export async function readSnapshots(
  storage: VaultStorage,
  folder: string,
  skipped: SkippedFile[] | null,
  exclude: ReadonlySet<string> = new Set(),
): Promise<ReadSnapshot[]> {
  const trust = trustOf(storage);
  const files = await listFiles(storage, `${folder}/snapshots`);
  const signatures = trust === null ? null : await readSignatures(storage, folder, files);
  const snapshots: ReadSnapshot[] = [];
  for (const entry of files.filter((name) => name.endsWith(".snap"))) {
    const path = `${folder}/snapshots/${entry}`;
    if (exclude.has(path)) continue;
    try {
      const signed = trust === null ||
        await trust.snapshotSigned(folder, entry, signatures?.get(entry) ?? new Map());
      if (!signed) throw new VaultFileError("unsigned", "no admitted device signed the snapshot");
      const snapshot = await decodeSnapshot(await storage.read(path), entry);
      snapshots.push({ ...snapshot, name: entry, thinned: CrdtDocument.isThinned(snapshot.state) });
    } catch (error) {
      if (!(error instanceof VaultFileError)) throw error;
      skipped?.push({ path, problem: error.problem });
    }
  }
  return snapshots.sort(compareSnapshots);
}

/**
 * The signatures beside each snapshot, by snapshot and then by device. A signature file that is
 * not 64 bytes is no signature.
 */
async function readSignatures(
  storage: VaultStorage,
  folder: string,
  files: readonly string[],
): Promise<Map<string, Map<string, Uint8Array>>> {
  const found = new Map<string, Map<string, Uint8Array>>();
  for (const name of files) {
    const read = readSnapshotSignatureName(name);
    if (read === null) continue;
    const bytes = await storage.read(`${folder}/snapshots/${name}`).catch((error: unknown) => {
      if (error instanceof StorageMissingError) return new Uint8Array(0);
      throw error;
    });
    if (bytes.byteLength !== 64) continue;
    const devices = found.get(read.snapshot) ?? new Map<string, Uint8Array>();
    devices.set(read.replica, bytes);
    found.set(read.snapshot, devices);
  }
  return found;
}

/**
 * True when `document` already holds every change in `changes`, a chunk's payload, what was read
 * of it, or a snapshot's state. Bytes that cannot be read hold nothing, so they are imported and
 * refused by name.
 */
export function holds(document: CrdtDocument, changes: Uint8Array | ChangeReach): boolean {
  try {
    return document.includes(changes);
  } catch (error) {
    if (!(error instanceof CrdtError)) throw error;
    return false;
  }
}

/**
 * Imports `snapshots` (best first) into `document` and returns the chunks they cover, per
 * replica, with the state of the first one imported. The best is always imported; each other
 * one only when it holds changes the document lacks (ADR-0169). Two devices that compacted
 * while apart each wrote a snapshot the other's does not cover, and each removed chunks only its
 * own holds, so opening reads both. A snapshot whose state cannot be read covers nothing and is
 * listed by its own name like any other damaged file (#481).
 */
export function importSnapshots(
  document: CrdtDocument,
  folder: string,
  snapshots: readonly ReadSnapshot[],
  skipped: SkippedFile[],
): { covered: Map<string, number>; first: Uint8Array | null } {
  const covered = new Map<string, number>();
  let first: Uint8Array | null = null;
  for (const [index, snapshot] of snapshots.entries()) {
    if (index > 0 && holds(document, snapshot.state)) continue;
    try {
      document.import(snapshot.state);
    } catch (error) {
      if (!(error instanceof CrdtError)) throw error;
      skipped.push({ path: `${folder}/snapshots/${snapshot.name}`, problem: error.problem });
      continue;
    }
    first ??= snapshot.state;
    // The state holds every snapshot imported, so it covers the most each one covers.
    for (const [replica, count] of snapshot.coverage) {
      covered.set(replica, Math.max(count, covered.get(replica) ?? 0));
    }
  }
  return { covered, first };
}

/**
 * One decoded chunk, with the replica that wrote it, its number in that replica's folder and the
 * earlier numbers of that replica it withdraws.
 */
export interface ChunkBlob {
  readonly replica: string;
  readonly number: number;
  readonly bytes: Uint8Array;
  readonly withdrawn: readonly number[];
  /**
   * The write-once files of the folder its replica vouches for (ADR-0444).
   */
  readonly inventory: readonly InventoryEntry[];
  /**
   * What its changes reach, as the trust check read it, so opening never reads it twice. Null in
   * a vault that signs nothing, and for changes that cannot be read.
   */
  readonly reach: ChangeReach | null;
}

/**
 * Reads every chunk after the covered ones, replica by replica, in number order, and lists the
 * numbers of the covered ones still on disk. Also returns the highest chunk number `replica` has
 * written, so its next chunk takes the number after. A chunk a later chunk of its replica
 * withdraws (ADR-0408 §3) is not read, and neither is one named in `exclude`.
 */
export async function collectChunks(
  storage: VaultStorage,
  folder: string,
  replica: string,
  covered: Map<string, number>,
  skipped: SkippedFile[],
  exclude: ReadonlySet<string> = new Set(),
): Promise<{ chunks: ChunkBlob[]; covered: Map<string, number[]>; ownLast: number }> {
  const chunks: ChunkBlob[] = [];
  const onDisk = new Map<string, number[]>();
  let ownLast = 0;
  for (const writer of await listFolders(storage, `${folder}/changes`)) {
    if (!ID_PATTERN.test(writer)) {
      skipped.push({ path: `${folder}/changes/${writer}`, problem: "wrong_replica" });
      continue;
    }
    const from = covered.get(writer) ?? 0;
    const numbers = await listChunkNumbers(storage, folder, writer);
    const read: ChunkBlob[] = [];
    for (const number of numbers) {
      if (number <= from) continue;
      // A chunk left out (a held one, being rebased) still counts in the numbers, so the next
      // chunk written never takes its number.
      if (exclude.has(`${folder}/changes/${writer}/${chunkName(number)}`)) continue;
      const chunk = await readChunk(storage, folder, writer, number, skipped);
      if (chunk !== null) read.push(chunk);
    }
    const withdrawn = new Set(read.flatMap((chunk) => chunk.withdrawn));
    chunks.push(...read.filter((chunk) => !withdrawn.has(chunk.number)));
    onDisk.set(writer, numbers.filter((number) => number <= from));
    if (writer === replica) ownLast = numbers.at(-1) ?? 0;
  }
  return { chunks, covered: onDisk, ownLast };
}

/**
 * One chunk read from disk and checked, or null when it is damaged or refused, which is added to
 * `skipped`.
 */
export async function readChunk(
  storage: VaultStorage,
  folder: string,
  replica: string,
  number: number,
  skipped: SkippedFile[],
): Promise<ChunkBlob | null> {
  const path = `${folder}/changes/${replica}/${chunkName(number)}`;
  try {
    return await readCheckedChunk(storage, trustOf(storage), folder, replica, number);
  } catch (error) {
    if (!(error instanceof VaultFileError)) throw error;
    // Every file left out is logged with the check that refused it and nothing from the vault's
    // text: the path holds only ids and numbers, and the message the chunk's format byte.
    logFailure(error, "vault-worker");
    skipped.push({ path, problem: error.problem });
    return null;
  }
}

/**
 * One chunk read from disk, refused by name when it is damaged, or when the trust it is read under
 * does not accept it.
 */
export async function readCheckedChunk(
  storage: VaultStorage,
  trust: VaultTrust | null,
  folder: string,
  replica: string,
  number: number,
): Promise<ChunkBlob> {
  const path = `${folder}/changes/${replica}/${chunkName(number)}`;
  const file = await readChunkFile(await storage.read(path), { replica, number });
  const { problem, reach } = trust === null
    ? { problem: null, reach: null }
    : await trust.chunkProblem(folder, replica, number, file);
  if (problem !== null) {
    throw new VaultFileError(
      problem,
      `${path} is not a chunk this vault's ledger accepts (${problem}, chunk format ${
        file.header[4]
      })`,
    );
  }
  return {
    replica,
    number,
    bytes: file.payload,
    withdrawn: file.withdrawn,
    inventory: file.inventory,
    reach,
  };
}

/**
 * The chunks a snapshot claims to cover, still on disk, that the document does not hold: a
 * snapshot's coverage is only what it claims (ADR-0169). Each replica's highest covered chunk
 * is read first; when the document holds it, the snapshot holds what it claims of that replica
 * and nothing more is read, so opening right after a compaction stays as fast as before.
 */
export async function coveredButLacking(
  storage: VaultStorage,
  folder: string,
  document: CrdtDocument,
  covered: Map<string, number[]>,
  skipped: SkippedFile[],
  newest: ChunkBlob[] = [],
): Promise<ChunkBlob[]> {
  const lacking: ChunkBlob[] = [];
  for (const [writer, numbers] of covered) {
    const highest = numbers.at(-1);
    if (highest === undefined) continue;
    const last = await readChunk(storage, folder, writer, highest, skipped);
    if (last !== null) newest.push(last);
    if (last !== null && holds(document, last.reach ?? last.bytes)) continue;
    for (const number of numbers) {
      const chunk = number === highest
        ? last
        : await readChunk(storage, folder, writer, number, skipped);
      if (chunk !== null && !holds(document, chunk.reach ?? chunk.bytes)) lacking.push(chunk);
    }
  }
  return lacking;
}

/**
 * The `doc.json` conflict among `chunks` (ADR-0444): a chunk that vouches for a `doc.json` whose
 * SHA-256 is not `held`, the one read here, means another device holds a different `doc.json`
 * for this folder, or the backend changed this one. Every device that reads such a chunk lists
 * the folder's `doc.json` as `conflict`, so the devices never disagree in silence.
 */
export function manifestConflict(
  folder: string,
  held: string,
  chunks: readonly ChunkBlob[],
): SkippedFile | null {
  const differs = chunks.some((chunk) =>
    chunk.inventory.some((entry) => entry.name === "doc.json" && entry.sha256 !== held)
  );
  return differs ? { path: `${folder}/doc.json`, problem: "conflict" } : null;
}

/**
 * Imports chunks into `doc` and returns the ones that went in. One batch is far faster; if a
 * payload is damaged, it falls back to one at a time so only the damaged chunk is skipped.
 */
export function importChunks(
  document: CrdtDocument,
  folder: string,
  chunks: readonly ChunkBlob[],
  skipped: SkippedFile[],
): ChunkBlob[] {
  try {
    document.importBatch(chunks.map((chunk) => chunk.bytes));
    return [...chunks];
  } catch (error) {
    if (!(error instanceof CrdtError)) throw error;
  }
  const imported: ChunkBlob[] = [];
  for (const chunk of chunks) {
    try {
      document.import(chunk.bytes);
      imported.push(chunk);
    } catch (error) {
      if (!(error instanceof CrdtError)) throw error;
      // A chunk built on history thinned away is kept and named, never dropped (ADR-0064).
      skipped.push({
        path: `${folder}/changes/${chunk.replica}/${chunkName(chunk.number)}`,
        problem: error.problem === "history_trimmed" ? "history_trimmed" : "corrupt",
      });
    }
  }
  return imported;
}

/**
 * Which chunks the document holds in full, per replica. A chunk counts as covered only when
 * it, and every chunk before it, is fully in the document: one waiting on changes not seen
 * yet is read again next time. A number a replica's own later chunk withdraws counts as held,
 * so the gap it leaves never holds the replica back (ADR-0408 §3).
 */
export function contiguousCoverage(
  document: CrdtDocument,
  covered: Map<string, number>,
  imported: ChunkBlob[],
): Map<string, number> {
  const contiguous = new Map(covered);
  imported.sort((left, right) =>
    (left.replica < right.replica ? -1 : left.replica > right.replica ? 1 : 0) ||
    left.number - right.number
  );
  const withdrawn = new Map<string, Set<number>>();
  for (const chunk of imported) {
    const set = withdrawn.get(chunk.replica) ?? new Set<number>();
    for (const number of chunk.withdrawn) set.add(number);
    withdrawn.set(chunk.replica, set);
  }
  for (const chunk of imported) {
    let reached = contiguous.get(chunk.replica) ?? 0;
    while (withdrawn.get(chunk.replica)?.has(reached + 1) === true) reached++;
    if (chunk.number === reached + 1 && document.includes(chunk.reach ?? chunk.bytes)) {
      contiguous.set(chunk.replica, chunk.number);
    } else if (reached > 0) contiguous.set(chunk.replica, reached);
  }
  return contiguous;
}

/**
 * A document's whole history as its files hold it now, read as opening reads it (snapshots, then
 * the chunks they do not hold, each checked under the storage's trust) into a document of no
 * writer, for a look at what versions it holds. The caller frees it. Nothing is added to a skipped
 * list: this reads another document's files, and that document's own open reports them.
 */
export async function readDocumentHistory(
  storage: VaultStorage,
  folder: string,
): Promise<CrdtDocument> {
  const skipped: SkippedFile[] = [];
  const document = CrdtDocument.create();
  try {
    const snapshots = await readSnapshots(storage, folder, skipped);
    const { covered } = importSnapshots(document, folder, snapshots, skipped);
    // No replica of this device is the writer of a document read only to look at it.
    const found = await collectChunks(storage, folder, "", covered, skipped);
    const lacking = await coveredButLacking(storage, folder, document, found.covered, skipped);
    importChunks(document, folder, [...lacking, ...found.chunks], skipped);
    return document;
  } catch (error) {
    document.free();
    throw error;
  }
}

/**
 * The numbers of the chunks in one replica's folder of a document, in order.
 */
export async function listChunkNumbers(
  storage: VaultStorage,
  folder: string,
  replica: string,
): Promise<number[]> {
  if (!ID_PATTERN.test(replica)) return [];
  const numbers: number[] = [];
  for (const name of await listFiles(storage, `${folder}/changes/${replica}`)) {
    const number = readChunkName(name);
    if (number !== undefined) numbers.push(number);
  }
  return numbers.sort((left, right) => left - right);
}

/**
 * The files of a folder. A list never shows a file still being written (or left by a crash
 * mid-write).
 */
export async function listFiles(storage: VaultStorage, folder: string): Promise<string[]> {
  return (await storage.list(folder)).filter((entry) => !entry.isFolder).map((entry) => entry.name);
}

/**
 * The folders of a folder.
 */
export async function listFolders(storage: VaultStorage, folder: string): Promise<string[]> {
  return (await storage.list(folder)).filter((entry) => entry.isFolder).map((entry) => entry.name);
}

/**
 * A snapshot on disk: its file name and the chunks it covers, per replica.
 */
export interface SnapshotOnDisk {
  readonly name: string;
  readonly coverage: Coverage;
  /**
   * True for a thinned snapshot, which keeps its history only after a cut (ADR-0064).
   */
  readonly thinned: boolean;
}

/**
 * Every readable snapshot of a document, best first as opening picks (`compareSnapshots`).
 * Damaged ones are left out.
 */
export async function listSnapshots(
  storage: VaultStorage,
  folder: string,
): Promise<SnapshotOnDisk[]> {
  return (await readSnapshots(storage, folder, null)).map(({ name, coverage, thinned }) => ({
    name,
    coverage,
    thinned,
  }));
}
