/**
 * @module
 *
 * How a relationship answer is kept inside its token budget (ADR-0320): over it, the frames and
 * groups farthest from the focus fold into one node each, deepest first and those that save the
 * most first among equals, until the estimate fits. A frame holding a focus block never folds.
 * The estimate counts each line's characters once: what the blocks inside a frame and the
 * connectors among them take, against the folded node and one merged edge for each connector
 * crossing its edge, at most.
 *
 * ```mermaid
 * flowchart LR
 *   SHOWN["blocks shown"] --> COST["characters inside each frame, connectors crossing it"]
 *   COST --> ORDER["farthest, deepest, largest saving first"]
 *   ORDER --> FOLD{"over the budget?"}
 *   FOLD -->|"yes"| NEXT["fold the next frame"] --> FOLD
 *   FOLD -->|"no"| DONE["the frames to fold"]
 * ```
 */
import type { RelationshipQuery } from "@notorious/protocol";
import type { RelationshipIndex } from "./relationshipIndex.ts";
import { foldedLine } from "./relationshipLayout.ts";
import { holdersOf, isContainer, type Region } from "./relationshipRegion.ts";
import { geometryLine } from "./relationshipText.ts";

/**
 * The characters a merged edge line takes at most, written between two short aliases with a
 * count of connectors.
 */
const MERGED_EDGE_CHARACTERS = 40;

/**
 * What folding one frame would save.
 */
interface FoldCandidate {
  readonly id: string;
  /**
   * The characters of every line inside it, its own subgraph lines included, and of the
   * connectors with both ends inside it.
   */
  inner: number;
  /**
   * How many connectors have one end inside it.
   */
  crossing: number;
  /**
   * The fewest connectors from the focus of any block inside it; 0 for the whole board.
   */
  distance: number;
  readonly depth: number;
  readonly folded: number;
}

/**
 * The characters block `id` takes as it is written, with its line break, its subgraph's `end`
 * line when it holds others and its geometry line at that detail.
 */
export function blockCharacters(
  index: RelationshipIndex,
  id: string,
  detail: RelationshipQuery["detail"],
): number {
  const block = index.block(id);
  if (block === undefined) return 0;
  const line = index.blockLine(id, detail).length +
    (isContainer(index, id) ? "\nend\n".length : 1);
  return line + (detail === "geometry" ? geometryLine(block.alias, block).length + 1 : 0);
}

/**
 * The characters connector `id` takes as its own line, with its line break.
 */
export function linkCharacters(
  index: RelationshipIndex,
  id: string,
  detail: RelationshipQuery["detail"],
): number {
  const line = index.linkLine(id, detail);
  return line === "" ? 0 : line.length + 1;
}

/**
 * The frames that may fold: every one shown that holds no focus block and is no focus block.
 */
function candidatesOf(
  index: RelationshipIndex,
  region: Region,
  shown: ReadonlySet<string>,
): Map<string, FoldCandidate> {
  const holdsFocus = new Set<string>();
  for (const id of region.focus) {
    for (const holder of holdersOf(index, id)) holdsFocus.add(holder.id);
  }
  const candidates = new Map<string, FoldCandidate>();
  for (const id of shown) {
    if (holdsFocus.has(id) || region.focus.has(id) || !isContainer(index, id)) continue;
    const block = index.block(id);
    if (block === undefined) continue;
    candidates.set(id, {
      id,
      inner: 0,
      crossing: 0,
      distance: region.distance === null ? 0 : Number.POSITIVE_INFINITY,
      depth: holdersOf(index, id).length,
      folded: foldedLine(block, 0).length + 1,
    });
  }
  return candidates;
}

/**
 * The frames among `candidates` holding block `id`, it included when it is one.
 */
function candidateHolders(
  index: RelationshipIndex,
  id: string,
  candidates: ReadonlyMap<string, FoldCandidate>,
): FoldCandidate[] {
  const found: FoldCandidate[] = [];
  const own = candidates.get(id);
  if (own !== undefined) found.push(own);
  for (const holder of holdersOf(index, id)) {
    const candidate = candidates.get(holder.id);
    if (candidate !== undefined) found.push(candidate);
  }
  return found;
}

/**
 * Counts what each candidate holds: the characters of its blocks and inner connectors, the
 * connectors crossing its edge and its nearest block to the focus. Answers every line's
 * characters together.
 */
function measure(
  index: RelationshipIndex,
  query: RelationshipQuery,
  region: Region,
  shown: ReadonlySet<string>,
  links: readonly string[],
  candidates: ReadonlyMap<string, FoldCandidate>,
): number {
  let total = 0;
  for (const id of shown) {
    const characters = blockCharacters(index, id, query.detail);
    total += characters;
    const distance = region.distance?.get(id);
    for (const holder of candidateHolders(index, id, candidates)) {
      holder.inner += characters;
      if (distance !== undefined) holder.distance = Math.min(holder.distance, distance);
    }
  }
  for (const id of links) {
    const characters = linkCharacters(index, id, query.detail);
    total += characters;
    const connector = index.connector(id);
    const from = candidateHolders(index, connector?.from ?? "", candidates);
    const to = new Set(candidateHolders(index, connector?.to ?? "", candidates));
    for (const holder of from) {
      if (to.delete(holder)) holder.inner += characters;
      else holder.crossing += 1;
    }
    for (const holder of to) holder.crossing += 1;
  }
  return total;
}

/**
 * The frames to fold so the text of `shown` and `links` takes at most `budget` characters, as
 * the estimate counts them; none when it fits already.
 */
export function chooseFolds(
  index: RelationshipIndex,
  query: RelationshipQuery,
  region: Region,
  shown: ReadonlySet<string>,
  links: readonly string[],
  budget: number,
): Set<string> {
  const candidates = candidatesOf(index, region, shown);
  let total = measure(index, query, region, shown, links, candidates);
  const folded = new Set<string>();
  if (total <= budget || candidates.size === 0) return folded;
  const order = [...candidates.values()].sort((left, right) =>
    right.distance - left.distance || right.depth - left.depth ||
    (right.inner - right.folded) - (left.inner - left.folded)
  );
  // What each frame's folded parts saved already, so an outer frame counts only the rest.
  const saved = new Map<string, number>();
  for (const candidate of order) {
    if (total <= budget) break;
    const holders = holdersOf(index, candidate.id);
    if (holders.some((holder) => folded.has(holder.id))) continue;
    const cost = candidate.folded + candidate.crossing * MERGED_EDGE_CHARACTERS;
    const net = candidate.inner - cost - (saved.get(candidate.id) ?? 0);
    if (net <= 0) continue;
    // An outer frame folding takes in the frames folded inside it.
    for (const id of folded) {
      if (holdersOf(index, id).some((holder) => holder.id === candidate.id)) folded.delete(id);
    }
    folded.add(candidate.id);
    total -= net;
    for (const holder of holders) saved.set(holder.id, (saved.get(holder.id) ?? 0) + net);
  }
  return folded;
}
