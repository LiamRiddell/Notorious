/**
 * @module
 * A device's copy as it stood with only its held edits (ADR-0449 §4). After an update a device's
 * document holds the held chunks and everything it imported since, including newer data of the
 * plugin it could not edit; the rebase needs the copy a person would have had without those
 * imports, so the held edits are translated from the shape they were made in. That copy is the
 * document at the version the held chunks build on, with every later change of this replica's own
 * peers, and the base is the version the first held chunk builds on.
 */
import { CrdtDocument, loroOf, versionRecord, versionVectorOf } from "../crdt.ts";
import { isPeerOf } from "../writers.ts";

/**
 * The held copy and the version of everything the device had before its first held chunk.
 */
export interface HeldView {
  readonly held: CrdtDocument;
  readonly base: Uint8Array;
}

/**
 * The version `updates`, the held chunks' bytes in number order, build on, with each peer of
 * `replica` taken to its end in `full`; null when one does not read against `full`.
 */
function heldVersion(
  full: CrdtDocument,
  updates: readonly Uint8Array[],
  replica: string,
): Map<string, number> | null {
  const merged = new Map<string, number>();
  for (const update of updates) {
    const dependencies = full.dependenciesOf(update);
    if (dependencies === null) return null;
    for (const [peer, count] of Object.entries(dependencies)) {
      merged.set(peer, Math.max(merged.get(peer) ?? 0, count));
    }
  }
  for (const [peer, count] of Object.entries(versionRecord(loroOf(full).oplogVersion()))) {
    if (isPeerOf(peer, replica)) merged.set(peer, count);
  }
  return merged;
}

/**
 * The copy of `full` with only the edits held in `updates` (this replica's held chunks, in number
 * order) past the base, and the base. Null when the copy cannot be made safely: a chunk does not
 * read against `full`, or the copy does not reach every own change, so the caller keeps the edits
 * held rather than rebase a part of them.
 */
export function heldViewOf(
  full: CrdtDocument,
  updates: readonly Uint8Array[],
  replica: string,
): HeldView | null {
  const first = updates[0];
  if (first === undefined) return null;
  const baseRecord = full.dependenciesOf(first);
  const merged = heldVersion(full, updates, replica);
  if (baseRecord === null || merged === null) return null;
  const base = versionVectorOf(baseRecord);
  const version = versionVectorOf(Object.fromEntries(merged));
  if (base === null || version === null) return null;
  const held = full.at(version.encode());
  if (held === null) return null;
  // Every own change must be in the copy, or an edit would be left behind and then removed.
  const reached = versionRecord(loroOf(held).oplogVersion());
  const wanted = versionRecord(loroOf(full).oplogVersion());
  for (const [peer, count] of Object.entries(wanted)) {
    if (isPeerOf(peer, replica) && (reached[peer] ?? 0) < count) return null;
  }
  return { held, base: base.encode() };
}
