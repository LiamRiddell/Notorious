/**
 * @module
 * What compaction counts of a document's chunks, per replica (`Coverage`): how many a snapshot
 * covers past another, and whether one covers all of another.
 */
import type { Coverage } from "./files.ts";

/**
 * How many chunks past the best snapshot make a new snapshot worth writing.
 */
export const COMPACT_AFTER_CHUNKS = 32;

/**
 * True when `outer` covers every chunk `inner` covers.
 */
export function coversAll(outer: Coverage, inner: Coverage): boolean {
  for (const [replica, count] of inner) {
    if ((outer.get(replica) ?? 0) < count) return false;
  }
  return true;
}

/**
 * How many chunks `outer` covers past `inner`, counting only replicas where it is ahead.
 */
export function chunksPast(outer: Coverage, inner: Coverage): number {
  let past = 0;
  for (const [replica, count] of outer) past += Math.max(0, count - (inner.get(replica) ?? 0));
  return past;
}
