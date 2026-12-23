/**
 * @module
 * A chunk number this replica finds already taken by its own whole chunk (#3934, #3960). The disk,
 * or a network folder in front of it, can keep a file and still report the write as failed,
 * because the answer was lost after the file arrived. The save is then asked again for the same
 * number, which is refused for ever, and every later edit stays unsaved until the app is
 * restarted. A whole chunk under this replica's own name whose edits the writer already holds is
 * that earlier save, done, so the number is passed over and the pending edits, a superset of it,
 * go in the next one. A board's document and a content document write through the same walk.
 */
import { CrdtError, type UpdateSpan, updateSpans } from "@notorious/model";
import { loggedFallback } from "@notorious/validation/errorReports";
import { StorageExistsError, type VaultStorage } from "@notorious/storage";
import { chunkName, decodeChunk, VaultFileError } from "./files.ts";
import { FILE_SYSTEM_ERRORS } from "./fileFailures.ts";

/**
 * The most numbers one save passes over, so a folder full of someone else's chunks under this
 * replica's name ends the save in its refusal and not in a long walk.
 */
export const MOST_PASSED_OVER = 8;

/**
 * Whether a chunk's payload holds nothing the writer lacks: every edit in it is one the writer
 * already holds, as a document's `includes` or an update's `carriedBy` answers.
 */
export type PayloadHeld = (payload: Uint8Array) => boolean;

/**
 * Whether the chunk at `path` is this replica's own, whole, number `number`, and holds nothing
 * the writer lacks. A file that is gone, damaged, not a chunk of this name, or that brings an
 * edit the writer does not hold, answers false and the refusal stands. Nothing is changed.
 */
export async function ownChunkHeld(
  storage: VaultStorage,
  held: PayloadHeld,
  path: string,
  expected: { readonly replica: string; readonly number: number },
): Promise<boolean> {
  try {
    const payload = await decodeChunk(await storage.read(path), expected);
    return held(payload);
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

/**
 * Where one chunk went: its path and its number.
 */
export interface WrittenChunk {
  readonly path: string;
  readonly number: number;
}

/**
 * What writing one chunk needs: where this replica's chunks go and the number to try first, how to
 * make the file for a number, and what the writer already holds.
 */
export interface ChunkRequest {
  readonly folder: string;
  readonly replica: string;
  readonly first: number;
  readonly encode: (number: number) => Promise<Uint8Array>;
  readonly held: PayloadHeld;
  /**
   * Told each number passed over, at once, so the caller's own count of numbers moves on even when
   * a later number then fails.
   */
  readonly passedOver: (number: number) => void;
}

/**
 * Writes one chunk as this replica's own, from `first` on. A number taken by this replica's own
 * whole chunk that the writer holds is passed over (at most `MOST_PASSED_OVER` times) and the
 * chunk goes in the next number; any other file under a number is refused as the storage refuses
 * it, with the edits left unwritten for the caller to keep.
 */
export async function writeChunkPassingOver(
  storage: VaultStorage,
  request: ChunkRequest,
): Promise<WrittenChunk> {
  let passed = 0;
  for (let number = request.first;; number++) {
    const path = `${request.folder}/changes/${request.replica}/${chunkName(number)}`;
    try {
      await storage.create(path, await request.encode(number));
      return { path, number };
    } catch (error) {
      const taken = error instanceof StorageExistsError && passed < MOST_PASSED_OVER &&
        await ownChunkHeld(storage, request.held, path, { replica: request.replica, number });
      if (!taken) throw error;
      passed += 1;
      request.passedOver(number);
    }
  }
}

/**
 * Whether every change `payload` (an update) carries is also carried by one of `within`, read from
 * the updates' own headers without importing any of them, so it holds for updates that build on
 * history this thread does not have. A writer's changes are numbered in a row, so each update
 * carries a span of them, and a span is carried when the spans of `within` cover it. Throws a
 * `CrdtError` for damaged bytes.
 */
export function carriedBy(payload: Uint8Array, within: readonly Uint8Array[]): boolean {
  const held = new Map<string, UpdateSpan[]>();
  for (const update of within) {
    for (const span of updateSpans(update)) {
      held.set(span.peer, [...(held.get(span.peer) ?? []), span]);
    }
  }
  return updateSpans(payload).every((wanted) => {
    // Walk the spans held for this writer in order, carrying on the end of what is covered so far.
    const have = [...(held.get(wanted.peer) ?? [])].sort((left, right) => left.from - right.from);
    let covered = wanted.from;
    for (const span of have) {
      if (span.from > covered) break;
      covered = Math.max(covered, span.to);
    }
    return covered >= wanted.to;
  });
}
