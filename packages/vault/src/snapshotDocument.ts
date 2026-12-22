/**
 * @module
 * The document one snapshot on disk holds, read alone: compaction asks it whether a file it would
 * remove is held (ADR-0169).
 */
import { CrdtDocument, CrdtError } from "@notorious/model";
import { StorageMissingError, type VaultStorage } from "@notorious/storage";
import { decodeSnapshot, VaultFileError } from "./files.ts";

/**
 * A snapshot file's name: the SHA-256 of its bytes, then `.snap`.
 */
const SNAPSHOT_NAME = /^[0-9a-f]{64}\.snap$/;

/**
 * The document a snapshot on disk holds, read into a fresh document, or null when the file is
 * gone or cannot be read. Compaction asks it whether a file it would remove is held (ADR-0169).
 */
export async function readSnapshotDocument(
  storage: VaultStorage,
  folder: string,
  name: string,
): Promise<CrdtDocument | null> {
  // Only a snapshot's own name is read, so no name reaches outside the snapshots folder.
  if (typeof name !== "string" || !SNAPSHOT_NAME.test(name)) return null;
  try {
    const bytes = await storage.read(`${folder}/snapshots/${name}`);
    const document = CrdtDocument.create();
    document.import((await decodeSnapshot(bytes, name)).state);
    return document;
  } catch (error) {
    if (
      error instanceof VaultFileError || error instanceof CrdtError ||
      error instanceof StorageMissingError
    ) return null;
    throw error;
  }
}
