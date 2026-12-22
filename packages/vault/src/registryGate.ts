/**
 * @module
 * The flood gate for the asset registry's changes from other devices (#1664, ADR-0404 section 3).
 * Loro loads a whole map the first time any key of it is read, so a registry entry a hostile
 * replica gave 200,000 keys or a 5 MB value costs every read that reaches it 150 ms, against the
 * 10 ms `registry.read.100-of-50k` allows. A chunk from another replica that does not look like
 * the registry's own is therefore refused before it reaches the document (`registryViolations` in
 * `@notorious/model` says what that is): too many operations in the chunk or in one change, a
 * container, key or value the registry never writes. The refusal is by name, `flooded`, in the
 * skipped list, and so is every later chunk of the same replica, which builds on it
 * (`follows_flooded`). This device's own chunks are never looked at; it wrote them.
 */
import {
  type CrdtDocument,
  CrdtError,
  MAX_REGISTRY_CHUNK_OPERATIONS,
  registryViolations,
  updateSpans,
} from "@notorious/model";
import { type ChunkBlob, holds, type SkippedFile } from "./documentFiles.ts";
import { overlaps, spansOfChunk } from "./dependencyGate.ts";
import { chunkName } from "./files.ts";

/**
 * How many operations a chunk's header says it holds, or 0 for one that does not read, which the
 * import that follows refuses by name.
 */
function operationsIn(chunk: ChunkBlob): number {
  try {
    return updateSpans(chunk.bytes).reduce((total, span) => total + (span.to - span.from), 0);
  } catch (error) {
    if (error instanceof CrdtError) return 0;
    throw error;
  }
}

/**
 * Splits \`chunks\` into the ones that may be imported into \`document\` and the ones refused, which
 * are added to \`skipped\`. Only chunks of other replicas than \`replica\` that the document does not
 * hold yet are looked at.
 */
export function refuseFlooded(
  folder: string,
  replica: string,
  document: CrdtDocument,
  chunks: readonly ChunkBlob[],
  skipped: SkippedFile[],
): ChunkBlob[] {
  const foreign = chunks.filter((chunk) =>
    chunk.replica !== replica && !holds(document, chunk.bytes)
  );
  if (foreign.length === 0) return [...chunks];
  const ordered = [...foreign].sort((left, right) =>
    (left.replica < right.replica ? -1 : left.replica > right.replica ? 1 : 0) ||
    left.number - right.number
  );
  // A chunk of too many operations is refused from its header alone; only the rest is read.
  const big = new Set(
    ordered.filter((chunk) => operationsIn(chunk) > MAX_REGISTRY_CHUNK_OPERATIONS),
  );
  const rest = ordered.filter((chunk) => !big.has(chunk));
  const violations = registryViolations(document, rest.map((chunk) => chunk.bytes));
  const refused = new Set<ChunkBlob>();
  const stopped = new Set<string>();
  for (const chunk of ordered) {
    const flooded = big.has(chunk) ||
      violations.some((span) => overlaps(span, spansOfChunk(chunk)));
    if (!flooded && !stopped.has(chunk.replica)) continue;
    refused.add(chunk);
    skipped.push({
      path: `${folder}/changes/${chunk.replica}/${chunkName(chunk.number)}`,
      problem: flooded ? "flooded" : "follows_flooded",
    });
    stopped.add(chunk.replica);
  }
  return chunks.filter((chunk) => !refused.has(chunk));
}
