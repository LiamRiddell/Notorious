/**
 * @module
 * Compaction of a document's folder from its files alone (ADR-0414 section 6, #2058): the vault
 * worker never opens the document, which for a 1,000,000-cell document or a 50,000-asset registry
 * is the very cost the compaction worker takes off it. A content document is compacted after it
 * unloads, and the registry on its own chunk count during the session.
 *
 * ```mermaid
 * flowchart LR
 *   FILES["List the snapshots and chunks<br/>(no CRDT)"] --> DUE{"32 chunks past<br/>the best snapshot?"}
 *   FILES --> CANDIDATES["Files the best snapshot<br/>may let go of"]
 *   DUE -->|"yes"| WORKER["Compaction worker:<br/>rebuild, which chunks went in,<br/>which candidates the best holds"]
 *   CANDIDATES --> WORKER
 *   DUE -->|"no, but candidates"| LOOK["Compaction worker:<br/>read the best snapshot only"]
 *   WORKER --> WRITE["Write the snapshot"]
 *   WRITE --> REMOVE["Remove what the best<br/>snapshot held"]
 *   LOOK --> REMOVE
 * ```
 *
 * The rules are `compaction.ts`'s and are kept: a file is removed only once a snapshot that was
 * already on disk holds it, read from that snapshot's own state by the worker (ADR-0169), so a
 * snapshot that claims chunks it lacks, forged or damaged, removes none; a replica removes only its
 * own chunks and keeps its last; the snapshot is the same bytes on every device that holds the same
 * chunks. What the document store knows from opening, which chunks are in, the worker answers:
 * a chunk that waits on changes not seen yet is left out of the coverage the snapshot claims. A
 * run that fails (a worker that dies, a full disk) writes or removes nothing it did not finish, and
 * every file it leaves is one a reader can open.
 */
import { type ChunkId, rebuildFiles } from "./rebuildFiles.ts";
import { listChunkNumbers, type ReadSnapshot, readSnapshots } from "./documentFiles.ts";
import { chunksPast, COMPACT_AFTER_CHUNKS, coversAll } from "./compactionCoverage.ts";
import type { Rebuild } from "./compactionSupervisor.ts";
import {
  chunkName,
  type Coverage,
  decodeChunk,
  encodeSnapshot,
  snapshotSignatureName,
  VaultFileError,
} from "./files.ts";
import { CrdtDocument, CrdtError } from "@notorious/model";
import { IOError } from "@notorious/validation/errors";
import { ID_PATTERN } from "./ids.ts";
import { trustOf } from "./trust.ts";
import { StorageExistsError, StorageMissingError, type VaultStorage } from "@notorious/storage";

/**
 * What one compaction from files did.
 */
export interface FilesCompaction {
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
}

/**
 * A file the run may remove once the best snapshot holds it, with the bytes that say what it holds.
 */
interface Candidate {
  readonly path: string;
  readonly bytes: Uint8Array;
  /**
   * The signature file that goes with it, for a snapshot.
   */
  readonly signature: string | null;
}

const NOTHING: FilesCompaction = { written: null, removedChunks: 0, removedSnapshots: 0 };

/**
 * Compacts the document in `folder` as `replica`, reading and writing only its files; the CRDT
 * work is `rebuild`'s (a compaction worker). A snapshot is written when `minimum` chunks or more
 * lie past the best one; then the files the best snapshot from before this run holds are removed.
 */
export async function compactFiles(
  storage: VaultStorage,
  folder: string,
  replica: string,
  rebuild: Rebuild,
  minimum: number = COMPACT_AFTER_CHUNKS,
): Promise<FilesCompaction> {
  const snapshots = await readSnapshots(storage, folder, null);
  const best = snapshots[0];
  const base: Coverage = best?.coverage ?? new Map();
  const numbers = await chunkNumbersOf(storage, folder);
  const coverage = coverageOf(base, numbers);
  const due = chunksPast(coverage, base) >= Math.max(1, minimum);
  const candidates = best === undefined
    ? []
    : await candidatesOf(storage, folder, replica, best, snapshots, numbers);
  if (!due && candidates.length === 0) return NOTHING;
  // The best snapshot as it stood before this run decides what may go (ADR-0169).
  const held = due
    ? await write(storage, folder, snapshots, coverage, candidates, rebuild)
    : await inspect(best, candidates, rebuild);
  const removed = await remove(storage, candidates, held.held);
  return { written: held.written, ...removed };
}

/**
 * Writes the snapshot of `coverage` through `rebuild`, trimmed to the chunks the worker says went
 * in, and answers which candidates the best snapshot held.
 */
async function write(
  storage: VaultStorage,
  folder: string,
  snapshots: readonly ReadSnapshot[],
  coverage: Coverage,
  candidates: readonly Candidate[],
  rebuild: Rebuild,
): Promise<{ written: string | null; held: readonly boolean[] }> {
  // A snapshot that claims more than the files reach cannot be part of this one (buildState).
  let fitting = snapshots.filter((snapshot) =>
    [...snapshot.coverage].every(([replica, count]) => (coverage.get(replica) ?? 0) >= count)
  );
  let asking = candidates;
  let held: readonly boolean[] = [];
  for (let attempt = 0;; attempt++) {
    const { files, order } = await rebuildFiles(storage, folder, coverage, fitting);
    const rebuilt = await rebuild({ ...files, candidates: asking.map((file) => file.bytes) });
    if (attempt === 0) held = rebuilt.heldByBest;
    if (rebuilt.unreadable.length > 0) {
      // A snapshot the worker could not read covers nothing: without it, and with nothing removed
      // for the best one if that is the one (it stood for removals, and no longer does).
      if (rebuilt.unreadable.includes(0) && attempt === 0) held = candidates.map(() => false);
      const unreadable = new Set(rebuilt.unreadable);
      fitting = fitting.filter((_, index) => !unreadable.has(index));
      asking = [];
      continue;
    }
    const claimed = coveredBy(
      coverage,
      snapshots[0]?.coverage ?? new Map(),
      order,
      rebuilt.included,
    );
    if (chunksPast(claimed, snapshots[0]?.coverage ?? new Map()) === 0) {
      return { written: null, held };
    }
    checkAnswered(rebuilt.state);
    return { written: await put(storage, folder, claimed, rebuilt.state), held };
  }
}

/**
 * Refuses a worker's answered state that is not a readable snapshot, before it is written: a
 * snapshot is trusted to claim chunks, so a garbled one would hide them from a later run that sees
 * nothing past it. Reads the header only (no import), so the vault worker keeps its cost; the run
 * writes and removes nothing, and the next one finishes the work.
 */
function checkAnswered(state: Uint8Array): void {
  try {
    if (CrdtDocument.meta(state).kind === "snapshot") return;
  } catch (error) {
    if (!(error instanceof CrdtError)) throw error;
  }
  throw new IOError({
    code: "compaction.failed",
    message:
      `the compaction worker answered a state that is not a snapshot (${state.byteLength} bytes)`,
  });
}

/**
 * Asks the worker only what the best snapshot holds, for a run with nothing to write.
 */
async function inspect(
  best: ReadSnapshot | undefined,
  candidates: readonly Candidate[],
  rebuild: Rebuild,
): Promise<{ written: null; held: readonly boolean[] }> {
  if (best === undefined) return { written: null, held: [] };
  const answer = await rebuild({
    snapshots: [best.state],
    claimed: [],
    chunks: [],
    candidates: candidates.map((file) => file.bytes),
    inspectOnly: true,
  });
  return { written: null, held: answer.heldByBest };
}

/**
 * The coverage a snapshot may claim: `base` and, per replica, the chunks in `order` that the worker
 * says are in, from the first one on, with no chunk missing before it.
 */
function coveredBy(
  wanted: Coverage,
  base: Coverage,
  order: readonly ChunkId[],
  included: readonly boolean[],
): Coverage {
  const claimed = new Map(base);
  const stopped = new Set<string>();
  for (const [index, chunk] of order.entries()) {
    if (stopped.has(chunk.replica)) continue;
    if (included[index] !== true) {
      stopped.add(chunk.replica);
      continue;
    }
    claimed.set(chunk.replica, Math.max(chunk.number, claimed.get(chunk.replica) ?? 0));
  }
  // The snapshot never claims what the files did not reach.
  for (const [replica, count] of claimed) {
    claimed.set(replica, Math.min(count, wanted.get(replica) ?? count));
  }
  return claimed;
}

/**
 * Writes the snapshot of `coverage` holding `state` and signs it, as `DocumentStore.compact` does;
 * one already on disk is left, and the path is null.
 */
export async function put(
  storage: VaultStorage,
  folder: string,
  coverage: Coverage,
  state: Uint8Array,
): Promise<string | null> {
  const snapshot = await encodeSnapshot(coverage, state);
  const path = `${folder}/snapshots/${snapshot.name}`;
  let written = true;
  try {
    await storage.create(path, snapshot.bytes);
  } catch (error) {
    if (!(error instanceof StorageExistsError)) throw error;
    written = false;
  }
  await trustOf(storage)?.signSnapshot(folder, snapshot.name);
  return written ? path : null;
}

/**
 * Removes the candidates the best snapshot holds, and the signature of a snapshot removed.
 */
async function remove(
  storage: VaultStorage,
  candidates: readonly Candidate[],
  held: readonly boolean[],
): Promise<Pick<FilesCompaction, "removedChunks" | "removedSnapshots">> {
  let removedChunks = 0;
  let removedSnapshots = 0;
  for (const [index, file] of candidates.entries()) {
    if (held[index] !== true) continue;
    if (!await storage.remove(file.path)) continue;
    if (file.signature === null) removedChunks++;
    else {
      removedSnapshots++;
      await storage.remove(file.signature);
    }
  }
  return { removedChunks, removedSnapshots };
}

/**
 * Every replica's chunk numbers of a document, in order.
 */
async function chunkNumbersOf(
  storage: VaultStorage,
  folder: string,
): Promise<Map<string, number[]>> {
  const numbers = new Map<string, number[]>();
  const entries = await storage.list(`${folder}/changes`).catch((error: unknown) => {
    if (error instanceof StorageMissingError) return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isFolder || !ID_PATTERN.test(entry.name)) continue;
    numbers.set(entry.name, await listChunkNumbers(storage, folder, entry.name));
  }
  return numbers;
}

/**
 * The chunks the files reach, per replica: those past `base` that follow it with no number
 * missing. A gap ends a replica's run; the worker says which of them went in.
 */
function coverageOf(base: Coverage, numbers: ReadonlyMap<string, readonly number[]>): Coverage {
  const coverage = new Map(base);
  for (const [replica, held] of numbers) {
    const present = new Set(held);
    let reached = coverage.get(replica) ?? 0;
    while (present.has(reached + 1)) reached++;
    if (reached > 0) coverage.set(replica, reached);
  }
  return coverage;
}

/**
 * The files this replica may remove once the best snapshot holds them: its own chunks that the
 * snapshot claims, all but its last, and the other snapshots the best one covers in full.
 */
async function candidatesOf(
  storage: VaultStorage,
  folder: string,
  replica: string,
  best: ReadSnapshot,
  snapshots: readonly ReadSnapshot[],
  numbers: ReadonlyMap<string, readonly number[]>,
): Promise<Candidate[]> {
  const found: Candidate[] = [];
  const own = numbers.get(replica) ?? [];
  const claimed = best.coverage.get(replica) ?? 0;
  const last = own.at(-1) ?? 0;
  for (const number of own) {
    // The last chunk stays, so the folder always says how far this replica has numbered.
    if (number > claimed || number === last) continue;
    const path = `${folder}/changes/${replica}/${chunkName(number)}`;
    const payload = await readPayload(storage, path, replica, number);
    if (payload !== null) found.push({ path, bytes: payload, signature: null });
  }
  for (const snapshot of snapshots) {
    if (snapshot.name === best.name || !coversAll(best.coverage, snapshot.coverage)) continue;
    found.push({
      path: `${folder}/snapshots/${snapshot.name}`,
      bytes: snapshot.state,
      signature: `${folder}/snapshots/${snapshotSignatureName(snapshot.name, replica)}`,
    });
  }
  return found;
}

/**
 * A chunk's payload, or null for one that is gone or does not read, which stays for a person or a
 * later build to look at.
 */
async function readPayload(
  storage: VaultStorage,
  path: string,
  replica: string,
  number: number,
): Promise<Uint8Array | null> {
  try {
    return await decodeChunk(await storage.read(path), { replica, number });
  } catch (error) {
    if (error instanceof VaultFileError || error instanceof StorageMissingError) return null;
    throw error;
  }
}
