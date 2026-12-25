/**
 * @module
 * Taking in only what other devices wrote since the last look (ADR-0600, #3168). A document the
 * vault worker holds alone (the vault tree, the thread index, a thread) used to open its folder
 * afresh on every look that found a change, which read and imported every chunk again: 4.9 s for
 * one small change to a tree of 100,000 entries. The document now keeps which files it has taken
 * in, and a look reads only the others.
 *
 * - A chunk is held when its number is within the replica's contiguous run (`coverage`) or its
 *   path is in `chunksAbove`, the chunks imported beyond a gap.
 * - A snapshot is held when its name is in `knownSnapshots`: it was read and every change it
 *   holds is in the document, or this device wrote it.
 *
 * The files on disk do not change, so no format version moves and no migration ships.
 *
 * ```mermaid
 * flowchart TD
 *   LOOK["a look found other devices' files changed"] --> CHUNKS["read the chunks not held"]
 *   CHUNKS --> IMPORT["import them into the held document"]
 *   IMPORT --> SCHEMA{"a schema this build<br/>can write?"}
 *   SCHEMA -->|"no"| REBUILD["rebuild the document from the files<br/>without this look's chunks, shut it"]
 *   SCHEMA -->|"yes"| SNAPS{"a new snapshot holding<br/>a change the document lacks?"}
 *   SNAPS -->|"no"| DONE["remember the files: done"]
 *   SNAPS -->|"yes"| FULL["read the whole folder, as opening does"]
 * ```
 */
import { type CrdtDocument, type FamilyName, liveSchemaOf } from "@notorious/model";
import type { VaultStorage } from "@notorious/storage";
import { gateChunks } from "./chunkGate.ts";
import type { DocumentKind } from "./documentManifest.ts";
import {
  type ChunkBlob,
  collectChunks,
  contiguousCoverage,
  holds,
  importChunks,
  type ReadSnapshot,
  readSnapshots,
  type SkippedFile,
} from "./documentFiles.ts";
import { chunkName, readChunkName } from "./files.ts";

/**
 * What a document remembers of the files it has taken in.
 */
export interface TakenFiles {
  /**
   * The chunks known to be in the document, per replica: 1 to n with no gap.
   */
  readonly coverage: Map<string, number>;
  /**
   * The paths of chunks imported beyond a gap in `coverage`, which a look does not read again.
   */
  readonly chunksAbove: Set<string>;
  /**
   * The names of snapshots read whose changes the document holds, or that this device wrote.
   */
  readonly knownSnapshots: Set<string>;
}

/**
 * The path of chunk `number` of `writer` in `folder`.
 */
export function chunkPath(folder: string, writer: string, number: number): string {
  return `${folder}/changes/${writer}/${chunkName(number)}`;
}

/**
 * The paths of the chunks of `imported` that lie beyond `coverage`, in a gap's shadow.
 */
export function aboveCoverage(
  folder: string,
  imported: readonly ChunkBlob[],
  coverage: ReadonlyMap<string, number>,
): string[] {
  return imported
    .filter((chunk) => chunk.number > (coverage.get(chunk.replica) ?? 0))
    .map((chunk) => chunkPath(folder, chunk.replica, chunk.number));
}

/**
 * What one look read that the document does not hold.
 */
export interface NewFiles {
  /**
   * The chunks that may be imported, after the document kind's gate.
   */
  readonly chunks: readonly ChunkBlob[];
  /**
   * The snapshots read that no earlier look took in.
   */
  readonly snapshots: readonly ReadSnapshot[];
  /**
   * Every chunk read, whether the gate let it in or not, for the `doc.json` conflict check.
   */
  readonly read: readonly ChunkBlob[];
  /**
   * The files that could not be read, with why; a damaged file is skipped, never fatal.
   */
  readonly skipped: SkippedFile[];
}

/**
 * Reads the chunks and snapshots of `folder` that `held` does not name, and nothing else. A file
 * that cannot be read now (a sync is still carrying it, or it is damaged) is left out and is read
 * again at the next look.
 */
export async function readNewFiles(
  storage: VaultStorage,
  folder: string,
  replica: string,
  kind: DocumentKind,
  document: CrdtDocument,
  held: TakenFiles,
): Promise<NewFiles> {
  const skipped: SkippedFile[] = [];
  const found = await collectChunks(
    storage,
    folder,
    replica,
    held.coverage,
    skipped,
    held.chunksAbove,
  );
  const gated = await gateChunks(kind, storage, folder, replica, document, found.chunks, skipped);
  const known = new Set([...held.knownSnapshots].map((name) => `${folder}/snapshots/${name}`));
  const snapshots = await readSnapshots(storage, folder, skipped, known);
  return { chunks: gated.admitted, snapshots, read: found.chunks, skipped };
}

/**
 * Imports `chunks` into `document` and adds what they brought to `held`: the contiguous runs
 * grow, and chunks beyond a gap are remembered by path. Answers the chunks that went in.
 */
export function takeInChunks(
  document: CrdtDocument,
  folder: string,
  chunks: readonly ChunkBlob[],
  held: TakenFiles,
  skipped: SkippedFile[],
): ChunkBlob[] {
  const imported = importChunks(document, folder, chunks, skipped);
  const coverage = contiguousCoverage(document, new Map(held.coverage), imported);
  for (const [writer, count] of coverage) {
    if ((held.coverage.get(writer) ?? 0) < count) held.coverage.set(writer, count);
  }
  for (const path of aboveCoverage(folder, imported, held.coverage)) held.chunksAbove.add(path);
  forgetClosedGaps(folder, held);
  return imported;
}

/**
 * Drops from `held.chunksAbove` the chunks a closed gap left within the contiguous run: they are
 * held by number now, no longer by path.
 */
export function forgetClosedGaps(folder: string, held: TakenFiles): void {
  for (const path of [...held.chunksAbove]) {
    const [writer, name] = path.slice(`${folder}/changes/`.length).split("/");
    const number = readChunkName(name ?? "");
    if (number !== undefined && number <= (held.coverage.get(writer ?? "") ?? 0)) {
      held.chunksAbove.delete(path);
    }
  }
}

/**
 * A copy of what `held` remembers, to put back when a look's files must not be kept.
 */
export function copyOfHeld(held: TakenFiles): TakenFiles {
  return {
    coverage: new Map(held.coverage),
    chunksAbove: new Set(held.chunksAbove),
    knownSnapshots: new Set(held.knownSnapshots),
  };
}

/**
 * Adds to `held` everything `other` remembers: the larger run of each replica, and every chunk
 * path and snapshot name.
 */
export function mergeHeld(folder: string, held: TakenFiles, other: TakenFiles): void {
  for (const [writer, count] of other.coverage) {
    if ((held.coverage.get(writer) ?? 0) < count) held.coverage.set(writer, count);
  }
  for (const path of other.chunksAbove) held.chunksAbove.add(path);
  for (const name of other.knownSnapshots) held.knownSnapshots.add(name);
  forgetClosedGaps(folder, held);
}

/**
 * Whether every snapshot in `snapshots` holds only changes `document` already has, so none of
 * them needs reading as a whole. A snapshot another device wrote after compacting usually holds
 * what the chunks already brought.
 */
export function snapshotsHeld(
  document: CrdtDocument,
  snapshots: readonly ReadSnapshot[],
): boolean {
  return snapshots.every((snapshot) => holds(document, snapshot.state));
}

/**
 * Why this build may not write `document` of `family` as it stands, or null when it may: a newer
 * schema, or one no step leads from. A thread or an index whose changes have not reached the
 * files has nothing to refuse.
 */
export function schemaProblemOf(
  family: FamilyName,
  document: CrdtDocument,
): { readonly newer: boolean; readonly message: string } | null {
  const live = liveSchemaOf(family, document);
  if (live.writable) return null;
  if (live.problem === "not_a_thread" || live.problem === "not_a_thread_index") return null;
  return { newer: live.newer, message: live.message };
}
