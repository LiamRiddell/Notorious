/**
 * @module
 * The state a compaction writes, rebuilt from a document's files (ADR-0414 §6, #1765). It touches
 * no storage: the vault worker reads the files and hands their bytes over, and this runs in the
 * compaction worker (compactionWorker.ts), so the CRDT work, and the memory it takes, leave the
 * vault worker with the thread that did it.
 *
 * ```mermaid
 * flowchart LR
 *   FILES["Snapshots best first,<br/>chunks they claim, chunks past them"] --> BASE["Import the snapshots"]
 *   BASE --> BIG{"Past 200,000<br/>operations?"}
 *   BIG -->|"no"| CANONICAL["Import the chunks in one batch;<br/>canonical snapshot, same bytes on every device"]
 *   BIG -->|"yes"| BINARY["Import the chunks one change at a time;<br/>binary snapshot"]
 * ```
 *
 * A document of at most 200,000 operations keeps the canonical route, so two devices write one
 * file (ADR-0351). A larger one takes the binary snapshot route, whose bytes follow the order its
 * changes arrived in: two devices may write two snapshots of one state, each named by its own
 * hash and signed as every snapshot is, and the next run removes the one the other covers.
 */
import { CrdtDocument, CrdtError } from "@notorious/model";
import { holds } from "./documentFiles.ts";

/**
 * The most operations a document may hold and still be compacted through the canonical route.
 */
export const CANONICAL_OPERATIONS = 200_000;

/**
 * The files one compaction rebuilds from, as bytes.
 */
export interface RebuildFiles {
  /**
   * The state of each snapshot the run's coverage fits, best first.
   */
  readonly snapshots: readonly Uint8Array[];
  /**
   * The payloads of the chunks those snapshots claim, still on disk: each is imported only when
   * the snapshots lack it (ADR-0169).
   */
  readonly claimed: readonly Uint8Array[];
  /**
   * The payloads of the chunks past the snapshots, up to the run's coverage.
   */
  readonly chunks: readonly Uint8Array[];
  /**
   * Files the run may remove if the best snapshot holds them (a chunk's payload, or another
   * snapshot's state); the answer says which it does (`heldByBest`), read from its own state alone
   * (ADR-0169).
   */
  readonly candidates?: readonly Uint8Array[];
  /**
   * Read only the best snapshot, to answer `heldByBest`: no chunk is imported and no state is
   * written, so a run that has nothing to write costs one snapshot's import.
   */
  readonly inspectOnly?: boolean;
}

/**
 * What a rebuild answers: the state, the route it took, and the index of every snapshot whose
 * state could not be read, which covers nothing.
 */
export interface RebuiltState {
  readonly state: Uint8Array;
  readonly route: "canonical" | "binary";
  readonly unreadable: readonly number[];
  /**
   * For each chunk in `chunks`, whether the rebuilt document holds every change in it: one that
   * waits on changes not seen yet does not, and no snapshot may claim it.
   */
  readonly included: readonly boolean[];
  /**
   * For each candidate, whether the best snapshot (the first in `snapshots`) holds it; all false
   * when that snapshot could not be read.
   */
  readonly heldByBest: readonly boolean[];
}

/**
 * Rebuilds the state a snapshot of `files` holds, by the route its size calls for: past
 * `canonicalOperations` (a test lowers it), the binary snapshot route.
 */
export function rebuildState(
  files: RebuildFiles,
  canonicalOperations: number = CANONICAL_OPERATIONS,
): RebuiltState {
  const document = CrdtDocument.create();
  const unreadable: number[] = [];
  const candidates = files.candidates ?? [];
  let heldByBest: boolean[] = candidates.map(() => false);
  let first: Uint8Array | null = null;
  for (const [index, state] of files.snapshots.entries()) {
    // Another snapshot is imported only when it holds changes the document lacks (ADR-0169).
    if (index > 0 && holds(document, state)) continue;
    try {
      document.import(state);
    } catch (error) {
      if (!(error instanceof CrdtError)) throw error;
      unreadable.push(index);
      continue;
    }
    first ??= state;
    // What the best snapshot holds is read before anything else is imported beside it.
    if (index === 0) heldByBest = candidates.map((bytes) => holds(document, bytes));
    if (files.inspectOnly === true) break;
  }
  if (files.inspectOnly === true) {
    return { state: new Uint8Array(0), route: "canonical", unreadable, included: [], heldByBest };
  }
  const blobs = [
    ...files.claimed.filter((bytes) => !holds(document, bytes)),
    ...files.chunks,
  ];
  // A thinned document keeps the canonical route, which knows how to rebuild on its base.
  const thinned = first !== null && CrdtDocument.isThinned(first);
  if (!thinned && document.operationCount() > canonicalOperations) {
    document.importChangesInOrder(blobs);
    return {
      state: document.exportSnapshot(),
      route: "binary",
      unreadable,
      included: includedIn(document, files.chunks),
      heldByBest,
    };
  }
  document.importBatch(blobs);
  const included = includedIn(document, files.chunks);
  if (!thinned && document.operationCount() > canonicalOperations) {
    return { state: document.exportSnapshot(), route: "binary", unreadable, included, heldByBest };
  }
  return {
    state: document.exportCanonicalSnapshot(first),
    route: "canonical",
    unreadable,
    included,
    heldByBest,
  };
}

/**
 * For each of `chunks`, whether `document` holds every change in it.
 */
function includedIn(document: CrdtDocument, chunks: readonly Uint8Array[]): boolean[] {
  return chunks.map((bytes) => holds(document, bytes));
}
