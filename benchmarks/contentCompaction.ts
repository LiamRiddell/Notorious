/**
 * @module
 * The routes a content document can be compacted by, for the content benchmark (#1661). ADR-0414
 * §6 settles it: the vault worker never compacts; a compaction worker started per run imports the
 * document from disk, writes the snapshot and exits. A document of at most 200,000 operations
 * keeps the canonical JSON route (`CrdtDocument.exportCanonicalSnapshot`, byte-identical on every
 * device, ADR-0351); a larger one is written through the binary snapshot route, a plain snapshot
 * of the imported document, named by its version and writer. The two routes review finding G5 of
 * ADR-0404 named as fallbacks are measured beside them: the JSON order read in slices of the
 * history (`exportJsonInIdSpan`), and the binary update read into a fresh document.
 */
import { LoroDoc, type PeerID } from "loro-crdt";
import { CrdtDocument } from "@notorious/model";
import { ArgumentOutOfRangeError, InvalidOperationError } from "@notorious/validation/errors";

/**
 * Every route measured: the two ADR-0414 uses, then the two G5 named.
 */
export const COMPACTION_ROUTES = ["json", "snapshot", "slices", "binary"] as const;

/**
 * One way to compact a document.
 */
export type CompactionRoute = typeof COMPACTION_ROUTES[number];

/**
 * The most operations a document may hold and still be compacted through the canonical route.
 */
export const CANONICAL_OPERATIONS = 200_000;

/**
 * How many operations of one writer a slice carries.
 */
export const SLICE_OPERATIONS = 100_000;

/**
 * The JavaScript heap a compaction process may take, in megabytes: a guard so a route that needs
 * far more stops there instead of taking the machine's memory.
 */
export const COMPACTION_HEAP_MEGABYTES = 2048;

/**
 * The route the compaction worker takes for a document of `operations` operations (ADR-0414 §6).
 */
export function chosenRoute(operations: number): CompactionRoute {
  return operations > CANONICAL_OPERATIONS ? "snapshot" : "json";
}

/**
 * Orders peer ids, which Loro gives as decimal text, by their numeric value, as the repository's
 * canonical route orders writers.
 */
export function comparePeers(left: string, right: string): number {
  if (left.length !== right.length) return left.length - right.length;
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The repository's canonical route: the document's files on disk (a snapshot and the chunks after
 * it) opened as a `CrdtDocument` and compacted by `exportCanonicalSnapshot`, as a board is.
 */
export function compactThroughJson(files: readonly Uint8Array[]): Uint8Array {
  const document = CrdtDocument.create();
  for (const file of files) document.import(file);
  return document.exportCanonicalSnapshot();
}

/**
 * How many operations of `peer`'s from `start` the next slice carries: whole changes only, at
 * least one and as many more as keep it within `limit`. A change cut in two is kept as two
 * changes and gives other bytes than the JSON route, so a slice never cuts one.
 */
export function sliceLength(
  source: LoroDoc,
  peer: PeerID,
  start: number,
  limit: number,
): number {
  const end = source.oplogVersion().get(peer) ?? 0;
  let length = 0;
  while (start + length < end) {
    const change = source.getChangeAt({ peer, counter: start + length });
    const through = change.counter + change.length - start;
    if (through <= length) {
      throw new InvalidOperationError({
        message: "a change does not hold the operation asked for",
      });
    }
    if (length > 0 && through > limit) break;
    length = through;
  }
  return length;
}

/**
 * The JSON route in slices: each writer's changes, writers in numeric order and each in counter
 * order, read in whole changes of about `sliceOperations` operations at a time into a fresh
 * document, so the history's JSON is never held whole. `afterSlice` runs after each slice, for a
 * memory reading.
 */
export function compactThroughSlices(
  source: LoroDoc,
  sliceOperations: number = SLICE_OPERATIONS,
  afterSlice: () => void = () => {},
): Uint8Array {
  if (!Number.isSafeInteger(sliceOperations) || sliceOperations < 1) {
    throw new ArgumentOutOfRangeError({
      message: "a slice must carry at least one operation",
      context: { argument: "sliceOperations" },
    });
  }
  const fresh = new LoroDoc();
  const peers: PeerID[] = [...source.oplogVersion().toJSON().keys()].sort(comparePeers);
  try {
    for (const peer of peers) carryPeer(source, fresh, peer, { sliceOperations, afterSlice });
    return fresh.export({ mode: "snapshot" });
  } finally {
    fresh.free();
  }
}

/**
 * Reads every change of `peer` from `source` into `into`, in counter order, a slice at a time.
 */
function carryPeer(
  source: LoroDoc,
  into: LoroDoc,
  peer: PeerID,
  slices: { readonly sliceOperations: number; readonly afterSlice: () => void },
): void {
  // An empty document's JSON update gives the envelope every slice is read in.
  const empty = new LoroDoc();
  const envelope = empty.exportJsonUpdates(undefined, undefined, false);
  empty.free();
  const end = source.oplogVersion().get(peer) ?? 0;
  let counter = 0;
  while (counter < end) {
    const length = sliceLength(source, peer, counter, slices.sliceOperations);
    into.importJsonUpdates({
      ...envelope,
      changes: source.exportJsonInIdSpan({ peer, counter, length }),
    });
    slices.afterSlice();
    counter += length;
  }
}

/**
 * The binary route: the whole history as one binary update into a fresh document.
 */
export function compactThroughBinary(source: LoroDoc): Uint8Array {
  const fresh = new LoroDoc();
  try {
    fresh.import(source.export({ mode: "update" }));
    return fresh.export({ mode: "snapshot" });
  } finally {
    fresh.free();
  }
}

/**
 * The binary snapshot route, as the compaction worker takes it (packages/vault/src/
 * compactionRebuild.ts): the last snapshot imported, the chunks since carried in one change at a
 * time (`CrdtDocument.importChangesInOrder`, since an import that mixes writers takes Loro's slow
 * path), and a snapshot of the result. Its bytes follow how the document was built, so two
 * devices may write two snapshots of one state.
 */
export function compactThroughSnapshot(files: readonly Uint8Array[]): Uint8Array {
  const [first, ...rest] = files;
  if (first === undefined) {
    throw new InvalidOperationError({ message: "a compaction needs at least one file" });
  }
  const document = CrdtDocument.create();
  document.import(first);
  document.importChangesInOrder(rest);
  return document.exportSnapshot();
}

/**
 * What one route did with one document: whether it finished, its peak memory, its time and the
 * snapshot it wrote, named by its SHA-256 so two routes' bytes can be compared.
 */
export interface RouteResult {
  readonly route: CompactionRoute;
  readonly completed: boolean;
  /**
   * The most the process held while the route ran, the open document included, over what the
   * runtime held before the document was opened.
   */
  readonly peakBytes: number;
  readonly milliseconds: number;
  readonly snapshotBytes: number;
  readonly digest: string;
  /**
   * Why the route did not finish, or an empty text.
   */
  readonly reason: string;
}

/**
 * The SHA-256 of `bytes`, as lower-case hex.
 */
export async function digestOf(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
