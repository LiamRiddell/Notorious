/**
 * @module
 * Whether a snapshot the content actor cut from its live copy holds the chunks it came with
 * (ADR-0441). The vault worker keeps no copy of a content document, so it cannot import the
 * snapshot to see; it reads, without importing, the span of each writer's changes the snapshot
 * carries and the span of each chunk, and the snapshot holds a chunk when, for every writer, it
 * reaches as far as the chunk does. A stale snapshot (cut before the chunks), one cut from another
 * document and bytes that do not read hold nothing.
 */
import { CrdtError, updateSpans } from "@notorious/model";

/**
 * True when `snapshot` holds every change in every one of `chunks`.
 */
export function snapshotHolds(snapshot: Uint8Array, chunks: readonly Uint8Array[]): boolean {
  try {
    const reached = new Map<string, number>();
    for (const span of updateSpans(snapshot)) {
      reached.set(span.peer, Math.max(span.to, reached.get(span.peer) ?? 0));
    }
    return chunks.every((chunk) =>
      updateSpans(chunk).every((span) => (reached.get(span.peer) ?? 0) >= span.to)
    );
  } catch (error) {
    // Bytes that do not read hold nothing; any other failure goes on.
    if (error instanceof CrdtError) return false;
    throw error;
  }
}
