/**
 * @module
 * Reading what update bytes would add to a document before any of it goes in (ADR-0444 addendum,
 * #1680 part c). A commit message sits inside the changes of an update and Loro offers no way to
 * read it from the bytes, so the changes are taken into a detached copy of the document, which
 * keeps only history and never builds state, and read from there. The document itself is never
 * touched, so a change that is not wanted yet has not been applied. Only the CRDT adapter's
 * package may name Loro (AGENTS.md, Structure).
 */
import { decodeImportBlobMeta, type PeerID } from "loro-crdt";
import { isNotoriousError } from "@notorious/validation/errors";
import { type CrdtDocument, CrdtError, loroOf, versionVectorOf } from "./crdt.ts";

/**
 * The Loro document behind a CrdtDocument, named for the helpers here.
 */
export type Behind = ReturnType<typeof loroOf>;

/**
 * The most changes read from one set of updates. A chunk holds far fewer; the bound keeps a
 * hostile file that packs a million one-operation changes from holding the vault worker.
 */
export const MAX_INCOMING_CHANGES = 200_000;

/**
 * A run of one writer's operations, from `from` up to but not including `to`.
 */
export interface UpdateSpan {
  readonly peer: PeerID;
  readonly from: number;
  readonly to: number;
}

/**
 * One change an update would add, with the message its commit carries.
 */
export interface IncomingChange extends UpdateSpan {
  readonly message: string | null;
}

/**
 * The peer ids and counter ranges an update carries, read without importing it; throws `corrupt`
 * for damaged bytes. A vault reads it to find which chunk holds a change.
 */
export function updateSpans(bytes: Uint8Array): UpdateSpan[] {
  try {
    const meta = decodeImportBlobMeta(bytes, false);
    const start = meta.partialStartVersionVector.toJSON();
    const spans: UpdateSpan[] = [];
    for (const [peer, end] of meta.partialEndVersionVector.toJSON()) {
      const from = start.get(peer) ?? 0;
      if (end > from) spans.push({ peer, from, to: end });
    }
    return spans;
  } catch (error) {
    throw new CrdtError("corrupt", `not a readable change set (${reasonOf(error)})`, {
      cause: error,
    });
  }
}

/**
 * Every change `blobs` would add to `document` that it does not hold, with its message, read in a
 * detached copy; `document` is left as it was. A blob that cannot be read, or builds on history
 * thinned away, adds nothing, as the import that follows refuses it by name. Changes that wait
 * on others not seen yet are not listed, since a document does not hold them either. With
 * `wanted`, only a change whose message it accepts is listed, so a large history is not held in
 * memory for the few changes that matter.
 */
export function incomingChanges(
  document: CrdtDocument,
  blobs: readonly Uint8Array[],
  wanted: (message: string) => boolean = () => true,
): IncomingChange[] {
  if (blobs.length === 0) return [];
  return withScratch(document, blobs, (copy, held) => changesPast(copy, held, wanted));
}

/**
 * Takes `blobs` into a detached copy of `document` and hands `read` the copy and the count of
 * changes `document` holds of each writer; the copy is freed after, and `document` is never
 * touched. For this package only.
 */
export function withScratch<Result>(
  document: CrdtDocument,
  blobs: readonly Uint8Array[],
  read: (copy: Behind, held: ReadonlyMap<string, number>) => Result,
): Result {
  const source = loroOf(document);
  const copy = source.fork();
  try {
    copy.detach();
    takeIn(copy, blobs);
    return read(copy, source.oplogVersion().toJSON());
  } finally {
    copy.free();
  }
}

/**
 * Imports `blobs` into `copy` as one batch, or one by one when the batch is refused, so a damaged
 * blob never hides the others' changes.
 */
function takeIn(copy: Behind, blobs: readonly Uint8Array[]): void {
  try {
    copy.importBatch([...blobs]);
    return;
  } catch (error) {
    // A fault in the caller goes on; damage is found blob by blob below.
    if (isNotoriousError(error)) throw error;
  }
  for (const blob of blobs) {
    try {
      copy.import(blob);
    } catch (error) {
      // A blob the real import refuses by name adds nothing here either.
      if (isNotoriousError(error)) throw error;
    }
  }
}

/**
 * The changes `copy` holds past the counts in `held`, in no particular order.
 */
function changesPast(
  copy: Behind,
  held: ReadonlyMap<string, number>,
  wanted: (message: string) => boolean,
): IncomingChange[] {
  const found: IncomingChange[] = [];
  for (const [peer, list] of copy.getAllChanges()) {
    const known = held.get(peer) ?? 0;
    for (const change of list) {
      const to = change.counter + change.length;
      if (to <= known) continue;
      const message = change.message ?? null;
      if (message === null || !wanted(message)) continue;
      found.push({
        peer,
        from: Math.max(change.counter, known),
        to,
        message,
      });
      if (found.length > MAX_INCOMING_CHANGES) {
        throw new CrdtError("too_large", `an update holds over ${MAX_INCOMING_CHANGES} changes`);
      }
    }
  }
  return found;
}

/**
 * True when `document` holds every change `frontiers` names, each written `counter@peer`: the
 * writer's count reaches past the counter. A frontier that does not read, or names a writer by
 * something other than a peer id, is not held. It reads the document's version, so a thinned
 * document still answers for changes before its cut.
 */
export function holdsFrontiers(document: CrdtDocument, frontiers: readonly string[]): boolean {
  const wanted: Record<string, number> = {};
  for (const frontier of frontiers) {
    const match = /^([0-9]{1,10})@([0-9]{1,20})$/.exec(frontier);
    if (match === null) return false;
    const [, counter = "", digits = ""] = match;
    const peer = `${BigInt(digits)}`;
    wanted[peer] = Math.max(wanted[peer] ?? 0, Number(counter) + 1);
  }
  const vector = versionVectorOf(wanted);
  if (vector === null) return false;
  const order = loroOf(document).oplogVersion().compare(vector);
  return order !== undefined && order >= 0;
}

/**
 * A short reason for a thrown value, for the message of an error (never shown to a person).
 */
function reasonOf(error: unknown): string {
  // Loro throws some refusals as plain text rather than as an Error.
  if (typeof error === "string") return error.slice(0, 200);
  return error instanceof Error ? error.message.slice(0, 200) : "unknown error";
}
