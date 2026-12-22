/**
 * @module
 * A chunk number this replica finds already taken by its own whole chunk (#3934). The disk, or a
 * network folder in front of it, can keep a file and still report the write as failed, because the
 * answer was lost after the file arrived. The save is then asked again for the same number, which
 * is refused for ever, and every later edit stays unsaved until the app is restarted. A whole chunk
 * under this replica's own name whose edits the document already holds is that earlier save, done,
 * so the number is passed over and the pending edits, a superset of it, go in the next one.
 */
import { type CrdtDocument, CrdtError } from "@notorious/model";
import { loggedFallback } from "@notorious/validation/errorReports";
import type { VaultStorage } from "@notorious/storage";
import { decodeChunk, VaultFileError } from "./files.ts";
import { FILE_SYSTEM_ERRORS } from "./fileFailures.ts";

/**
 * The most numbers one save passes over, so a folder full of someone else's chunks under this
 * replica's name ends the save in its refusal and not in a long walk.
 */
export const MOST_PASSED_OVER = 8;

/**
 * Whether the chunk at `path` is this replica's own, whole, number `number`, and holds nothing
 * the document lacks. A file that is gone, damaged, not a chunk of this name, or that brings an
 * edit the document does not hold, answers false and the refusal stands. The document is never
 * changed.
 */
export async function ownChunkHeld(
  storage: VaultStorage,
  document: CrdtDocument,
  path: string,
  expected: { readonly replica: string; readonly number: number },
): Promise<boolean> {
  try {
    const payload = await decodeChunk(await storage.read(path), expected);
    return document.includes(payload);
  } catch (error) {
    // A file that is gone, unreadable, damaged or not a chunk is not this save; the rest is logged.
    return loggedFallback(
      error,
      false,
      "vault-worker",
      VaultFileError,
      CrdtError,
      ...FILE_SYSTEM_ERRORS,
    );
  }
}
