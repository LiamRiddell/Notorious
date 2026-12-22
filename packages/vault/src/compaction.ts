/**
 * @module
 * Compaction of one document's folder (docs/architecture/vault-format.md, ADR-0062): in idle
 * time, the vault I/O worker writes a snapshot of the chunks it holds, then removes the files
 * an earlier snapshot already holds. History is kept in full; only the files that carry it
 * change, from many small chunks to one snapshot.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["The document as opened:<br/>snapshots and chunks"] --> PREVIOUS["previous: the best<br/>snapshot before this run"]
 *   OPEN -->|"enough chunks past it"| WRITE["Write a snapshot<br/>of every covered chunk"]
 *   PREVIOUS --> CHUNKS["Remove this replica's chunks<br/>previous's state holds, but its last"]
 *   PREVIOUS --> OLD["Remove snapshots<br/>previous covers"]
 * ```
 *
 * Three rules keep every step safe to stop at any point, and the vault the same on every
 * device:
 *
 * - **A file is removed only once a snapshot that was already on disk holds it.** A run never
 *   removes what its own new snapshot holds; the next run does, so a sync provider has a whole
 *   idle period to carry the new snapshot before the files it replaces disappear. What it holds
 *   is read from its state, never from the coverage it claims (ADR-0169).
 * - **A replica removes only its own chunks,** keeping its last one, so the folder keeps one
 *   writer and an older build still numbers its next chunk after it. Snapshots are named by
 *   their content and written by any replica, so any replica removes one that another
 *   snapshot on disk covers in full.
 * - **The snapshot is the same bytes on every device** that holds the same chunks
 *   (`DocumentStore.compact`), so two devices compacting at once write one file.
 *
 * A board's snapshot also thins its history when a cut is due (thinning.ts, ADR-0064): the
 * changes older than the vault's retention setting are written to an archive piece first, and
 * the snapshot keeps them only as the board they made. A thinned snapshot comes first among
 * snapshots that cover the same chunks, so the next run removes the whole one beside it.
 *
 * Then a board's archive is folded (folding.ts): checkpoints more than a year old become one a
 * day, in a new piece over the same versions, and the next run removes the pieces it covers.
 *
 * The boundary: the tree, the threads and each thread's messages are never thinned or folded.
 */
import { type DocumentStore, listChunkNumbers } from "./document.ts";
import { listSnapshots, type SnapshotOnDisk } from "./documentFiles.ts";
import { readSnapshotDocument } from "./snapshotDocument.ts";
import { type Rebuild, rebuildHere, rebuildInWorker } from "./compactionSupervisor.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { FILE_SYSTEM_ERRORS } from "./fileFailures.ts";
import {
  chunkName,
  type Coverage,
  decodeChunk,
  decodeSnapshot,
  snapshotSignatureName,
  VaultFileError,
} from "./files.ts";
import { type CrdtDocument, CrdtError } from "@notorious/model";
import { StorageMissingError, type VaultStorage } from "@notorious/storage";
import type { Retention } from "@notorious/protocol";
import { latestChangeTime, thinningFor } from "./thinning.ts";
import { foldArchive, piecesToFold } from "./folding.ts";

import { chunksPast, COMPACT_AFTER_CHUNKS, coversAll } from "./compactionCoverage.ts";
import { compactFiles } from "./compactionFiles.ts";

export { chunksPast, COMPACT_AFTER_CHUNKS, coversAll };

/**
 * What one compaction did.
 */
export interface CompactionResult {
  /**
   * The snapshot written, as a vault path, or null when none was due or it already existed.
   */
  readonly written: string | null;
  /**
   * How many of this replica's chunks were removed.
   */
  readonly removedChunks: number;
  /**
   * How many snapshots were removed.
   */
  readonly removedSnapshots: number;
  /**
   * A board's folded archive piece written (folding.ts), as a vault path, or null.
   */
  readonly folded: string | null;
  /**
   * How many archive pieces a folded one already on disk covers were removed.
   */
  readonly removedPieces: number;
}

/**
 * Compacts a document: writes a snapshot when `minimum` chunks or more lie past the best one,
 * or, for a board, when its history is due to be thinned under `retention`; then removes the
 * files the best snapshot from before this run holds. `store` must be the document as opened
 * from its folder, so its coverage includes that snapshot. `rebuild` does the CRDT work of a
 * snapshot written: the vault service runs it in a compaction worker (compactionSupervisor.ts).
 */
export async function compactDocument(
  store: DocumentStore,
  minimum: number = COMPACT_AFTER_CHUNKS,
  retention: Retention | null = null,
  rebuild: Rebuild = rebuildHere,
): Promise<CompactionResult> {
  // The archive as it was before this run decides what folding removes.
  const { storage, folder } = store;
  const pieces = await piecesToFold(storage, folder, store.manifest.kind, retention);
  const snapshots = await compactSnapshots(store, minimum, retention, rebuild);
  if (pieces === null) return { ...snapshots, folded: null, removedPieces: 0 };
  const latest = latestChangeTime(store.document);
  const start = store.document.historyStart();
  return { ...snapshots, ...await foldArchive(storage, folder, pieces, start, latest) };
}

/**
 * The snapshot part of a run: write one when due, thinned when a cut is, then remove what the
 * previous snapshot holds.
 */
async function compactSnapshots(
  store: DocumentStore,
  minimum: number,
  retention: Retention | null,
  rebuild: Rebuild,
): Promise<Pick<CompactionResult, "written" | "removedChunks" | "removedSnapshots">> {
  const before = await listSnapshots(store.storage, store.folder);
  const previous = trustedPrevious(store, before[0]);
  const base: Coverage = previous?.coverage ?? new Map();
  // Thinning is worked out only from a snapshot the open reached, as removing is.
  const thin = previous === null && before.length > 0 ? null : await thinningFor(store, retention);
  const due = chunksPast(store.coverage(), base) >= Math.max(1, minimum) || thin !== null;
  const written = due ? await store.compact(thin ?? undefined, rebuild) : null;
  // What previous holds is read from its own state, never from the coverage it claims.
  const held = previous === null
    ? null
    : await readSnapshotDocument(store.storage, store.folder, previous.name);
  if (previous === null || held === null) {
    return { written, removedChunks: 0, removedSnapshots: 0 };
  }
  const removedChunks = await removeHeldChunks(store, previous, held);
  const removedSnapshots = await removeCoveredSnapshots(store, before, previous, held);
  return { written, removedChunks, removedSnapshots };
}

/**
 * The best snapshot on disk, when the document opened from it: a snapshot whose state could
 * not be read, or that the open did not reach, holds nothing anything may be removed for.
 */
function trustedPrevious(
  store: DocumentStore,
  best: SnapshotOnDisk | undefined,
): SnapshotOnDisk | null {
  if (best === undefined) return null;
  const unread = store.skipped.some((file) =>
    file.path === `${store.folder}/snapshots/${best.name}`
  );
  return unread || !coversAll(store.coverage(), best.coverage) ? null : best;
}

/**
 * Removes this replica's chunks that `previous` holds, all but its last chunk, and answers how
 * many went. A chunk goes only when `held`, the state `previous` holds, has every change in it
 * (ADR-0169): a snapshot that claims chunks it lacks, forged or damaged, removes none of them.
 */
async function removeHeldChunks(
  store: DocumentStore,
  previous: SnapshotOnDisk,
  held: CrdtDocument,
): Promise<number> {
  const claimed = previous.coverage.get(store.replica) ?? 0;
  const numbers = await listChunkNumbers(store.storage, store.folder, store.replica);
  const last = numbers.at(-1) ?? 0;
  let removed = 0;
  for (const number of numbers) {
    // The last chunk stays, so the folder always says how far this replica has numbered.
    if (number > claimed || number === last) continue;
    const path = `${store.folder}/changes/${store.replica}/${chunkName(number)}`;
    const decode = (bytes: Uint8Array) => decodeChunk(bytes, { replica: store.replica, number });
    if (!await holdsFile(store, held, path, decode)) continue;
    if (await store.storage.remove(path)) removed++;
  }
  return removed;
}

/**
 * Removes every snapshot that `previous` covers in full and whose state `held` has, `previous`
 * apart, and answers how many went.
 */
async function removeCoveredSnapshots(
  store: DocumentStore,
  before: readonly SnapshotOnDisk[],
  previous: SnapshotOnDisk,
  held: CrdtDocument,
): Promise<number> {
  let removed = 0;
  for (const snapshot of before) {
    if (snapshot.name === previous.name || !coversAll(previous.coverage, snapshot.coverage)) {
      continue;
    }
    const path = `${store.folder}/snapshots/${snapshot.name}`;
    const decode = async (bytes: Uint8Array) => (await decodeSnapshot(bytes, snapshot.name)).state;
    if (!await holdsFile(store, held, path, decode)) continue;
    if (await store.storage.remove(path)) removed++;
    // This device's signature of a snapshot it removed goes with it (ADR-0404 section 4).
    await store.storage.remove(
      `${store.folder}/snapshots/${snapshotSignatureName(snapshot.name, store.replica)}`,
    );
  }
  return removed;
}

/**
 * True when `held` has every change in the file at `path`, read by `decode`. A file that is
 * gone or cannot be read is not held, so it stays for a person or a later build to look at.
 */
async function holdsFile(
  store: DocumentStore,
  held: CrdtDocument,
  path: string,
  decode: (bytes: Uint8Array) => Promise<Uint8Array>,
): Promise<boolean> {
  try {
    return held.includes(await decode(await store.storage.read(path)));
  } catch (error) {
    if (
      error instanceof VaultFileError || error instanceof CrdtError ||
      error instanceof StorageMissingError
    ) return false;
    throw error;
  }
}

/**
 * The vault service's compactions, run one at a time (ADR-0062): a board's once it is let go, and
 * the tree's when the vault closes. Loading a board waits for them, so a board is never read while
 * its files are being removed.
 */
export class CompactionQueue {
  #running: Promise<void> = Promise.resolve();
  /**
   * How a compaction rebuilds a document's state: in a compaction worker started for the run and
   * stopped after it, so the vault worker never holds the CRDT work (ADR-0414 §6, #1765). A
   * fault-injection test hands it a worker that fails or never answers.
   */
  rebuild: Rebuild = rebuildInWorker();

  /**
   * Compacts a document once the compactions queued before it finish, thinning a board's history
   * under `retention` (ADR-0064). One that fails changes nothing a reader needs: every step leaves
   * the folder readable, and the next one tries again. With `free`, the store is freed after.
   */
  queue(store: DocumentStore, retention: Retention | null = null, free = false): void {
    // A document shut to writes is left as its files are; a refused step leaves them readable,
    // other failures are logged, and a store let go is then freed in a task of its own (#1533).
    const run = () =>
      store.refusal === null
        ? compactDocument(store, COMPACT_AFTER_CHUNKS, retention, this.rebuild)
        : null;
    this.#running = this.#running.then(run).then(
      () => {},
      (error) => loggedFallback(error, undefined, "vault-worker", ...FILE_SYSTEM_ERRORS),
    ).finally(() => free && setTimeout(() => store.document.free(), 0));
  }

  /**
   * Compacts the document in `folder` from its files alone, without opening it here (#2058): a
   * content document once it unloads, and the asset registry on its own chunk count. Runs after the
   * compactions queued before it; a run that fails changes nothing a reader needs and is logged.
   */
  queueFiles(storage: VaultStorage, folder: string, replica: string): void {
    const run = () => compactFiles(storage, folder, replica, this.rebuild);
    this.#running = this.#running.then(run).then(
      () => {},
      (error) => loggedFallback(error, undefined, "vault-worker", ...FILE_SYSTEM_ERRORS),
    );
  }

  /**
   * Settles once the compactions queued so far have run.
   */
  async settled(): Promise<void> {
    await this.#running;
  }
}
