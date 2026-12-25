/**
 * @module
 * What a document holds back or refuses of the chunks and snapshots other devices wrote, by its
 * kind, before the CRDT reads them: a board waits for the documents its group links name (ADR-0444,
 * dependencyGate.ts, snapshotGate.ts) and the asset registry refuses a change that floods an entry (#1664, registryGate.ts). Every other
 * kind takes every chunk.
 */
import type { CrdtDocument } from "@notorious/model";
import type { VaultStorage } from "@notorious/storage";
import type { DocumentKind } from "./documentManifest.ts";
import type { ChunkBlob, ReadSnapshot, SkippedFile } from "./documentFiles.ts";
import { type GatedChunks, holdForDependencies } from "./dependencyGate.ts";
import { refuseFlooded } from "./registryGate.ts";
import { type GatedSnapshots, holdSnapshotsForDependencies } from "./snapshotGate.ts";

/**
 * Splits `snapshots` (best first) into the ones that may be imported into a document of `kind` and
 * the ones held until the documents their links name are here: only a board's are looked at
 * (snapshotGate.ts, #2254).
 */
export async function gateSnapshots(
  kind: DocumentKind,
  storage: VaultStorage,
  folder: string,
  snapshots: readonly ReadSnapshot[],
  skipped: SkippedFile[],
): Promise<GatedSnapshots> {
  if (kind !== "board") return { admitted: [...snapshots], waiting: [] };
  return await holdSnapshotsForDependencies(storage, folder, snapshots, skipped);
}

/**
 * Splits `incoming` into the chunks that may be imported into `document` and the ones held
 * (a board's) or refused (the registry's, added to `skipped`).
 */
export async function gateChunks(
  kind: DocumentKind,
  storage: VaultStorage,
  folder: string,
  replica: string,
  document: CrdtDocument,
  incoming: readonly ChunkBlob[],
  skipped: SkippedFile[],
): Promise<GatedChunks> {
  if (kind === "board") {
    return await holdForDependencies(storage, folder, replica, document, incoming);
  }
  if (kind === "assets") {
    return { admitted: refuseFlooded(folder, replica, document, incoming, skipped), waiting: [] };
  }
  return { admitted: [...incoming], waiting: [] };
}
