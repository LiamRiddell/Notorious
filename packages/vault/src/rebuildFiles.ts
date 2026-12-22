/**
 * @module
 * The files a compaction rebuilds a document's state from (ADR-0414 section 6): the snapshots that
 * fit the coverage and the chunks past them, read as bytes for the rebuild, which the compaction
 * worker does (compactionRebuild.ts). Reading is the vault worker's; the CRDT work is not.
 */
import { type Rebuild } from "./compactionSupervisor.ts";
import type { RebuildFiles } from "./compactionRebuild.ts";
import {
  listChunkNumbers,
  readCheckedChunk,
  type ReadSnapshot,
  readSnapshots,
} from "./documentFiles.ts";
import { chunkName, type Coverage, VaultFileError } from "./files.ts";
import { trustOf } from "./trust.ts";
import { StorageMissingError, type VaultStorage } from "@notorious/storage";

/**
 * Rebuilds a document's state from the snapshots and chunks that make up `coverage`, through
 * `rebuild` (compactionRebuild.ts). A snapshot whose state the rebuild could not read covers
 * nothing, so its files are read again without it, at most once per snapshot.
 */
export async function buildState(
  storage: VaultStorage,
  folder: string,
  coverage: Coverage,
  rebuild: Rebuild,
  held: ReadonlySet<string>,
): Promise<Uint8Array> {
  let fitting = (await readSnapshots(storage, folder, null)).filter((snapshot) =>
    !held.has(snapshot.name) &&
    [...snapshot.coverage].every(([replica, count]) => (coverage.get(replica) ?? 0) >= count)
  );
  for (;;) {
    const rebuilt = await rebuild((await rebuildFiles(storage, folder, coverage, fitting)).files);
    if (rebuilt.unreadable.length === 0) return rebuilt.state;
    const unreadable = new Set(rebuilt.unreadable);
    fitting = fitting.flatMap((snapshot, index) => unreadable.has(index) ? [] : [snapshot]);
  }
}

/**
 * One chunk of a document, by its replica and its number.
 */
export interface ChunkId {
  readonly replica: string;
  readonly number: number;
}

/**
 * The files a rebuild reads, as bytes (with the chunk each of `chunks` is, in order): the state of every snapshot in `fitting`, best first; the
 * chunks they claim still on disk, which the rebuild imports only where the snapshots lack them
 * (ADR-0169); and the chunks past them up to `coverage`. A chunk past them that is not on disk is
 * refused by name: the snapshot would claim a change it does not hold.
 */
export async function rebuildFiles(
  storage: VaultStorage,
  folder: string,
  coverage: Coverage,
  fitting: readonly ReadSnapshot[],
): Promise<{ files: RebuildFiles; order: ChunkId[] }> {
  const base = new Map<string, number>();
  for (const snapshot of fitting) {
    for (const [replica, count] of snapshot.coverage) {
      base.set(replica, Math.max(count, base.get(replica) ?? 0));
    }
  }
  const claimed: Uint8Array[] = [];
  const chunks: Uint8Array[] = [];
  const order: ChunkId[] = [];
  for (const [replica, upTo] of [...coverage].sort(([left], [right]) => (left < right ? -1 : 1))) {
    const from = base.get(replica) ?? 0;
    const onDisk = new Set(await listChunkNumbers(storage, folder, replica));
    for (const number of [...onDisk].filter((held) => held <= from && held <= upTo)) {
      const bytes = await readHeldChunk(storage, folder, replica, number);
      if (bytes !== null) claimed.push(bytes);
    }
    for (let number = from + 1; number <= upTo; number++) {
      const path = `${folder}/changes/${replica}/${chunkName(number)}`;
      if (!onDisk.has(number)) {
        // A number withdrawn by a later chunk of its replica is no gap (ADR-0408 §3).
        if (await withdrawnLater(storage, folder, replica, number, onDisk)) continue;
        throw new VaultFileError("missing", `${path} is not on disk`);
      }
      const chunk = await readCheckedChunk(storage, trustOf(storage), folder, replica, number);
      chunks.push(chunk.bytes);
      order.push({ replica, number });
    }
  }
  return {
    files: { snapshots: fitting.map((snapshot) => snapshot.state), claimed, chunks },
    order,
  };
}

/**
 * A chunk a snapshot claims to hold, or null when it cannot be read: the snapshot is trusted
 * for what it holds, so only a readable chunk it lacks is added.
 */
async function readHeldChunk(
  storage: VaultStorage,
  folder: string,
  replica: string,
  number: number,
): Promise<Uint8Array | null> {
  try {
    return (await readCheckedChunk(storage, trustOf(storage), folder, replica, number)).bytes;
  } catch (error) {
    if (error instanceof VaultFileError || error instanceof StorageMissingError) return null;
    throw error;
  }
}

/**
 * True when a chunk of `replica` after `number`, on disk, withdraws it.
 */
async function withdrawnLater(
  storage: VaultStorage,
  folder: string,
  replica: string,
  number: number,
  onDisk: ReadonlySet<number>,
): Promise<boolean> {
  for (const later of [...onDisk].filter((held) => held > number)) {
    const chunk = await readCheckedChunk(storage, trustOf(storage), folder, replica, later)
      .catch((error: unknown) => {
        if (error instanceof VaultFileError) return null;
        throw error;
      });
    if (chunk?.withdrawn.includes(number) === true) return true;
  }
  return false;
}
