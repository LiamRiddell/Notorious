/**
 * @module
 *
 * Which blocks a relationship read answers (ADR-0320): the whole board, or the focus blocks,
 * everything a frame or group among them holds, and every block within `depth` connectors of them
 * followed `direction`, each with its fewest connectors from the focus. The frames and groups
 * holding those blocks are shown around them as subgraphs, without the rest of what they hold.
 *
 * ```mermaid
 * flowchart LR
 *   FOCUS["focus ids"] --> HELD["with what their frames hold"]
 *   HELD --> REACH["breadth first along the connectors, depth rings"]
 *   REACH --> SHOWN["with the frames that hold them"]
 * ```
 */
import type { RelationshipQuery } from "@notorious/protocol";
import type { IndexedBlock, RelationshipIndex } from "./relationshipIndex.ts";
import { holdsOthers } from "./relationshipText.ts";

/**
 * The blocks a read answers.
 */
export interface Region {
  /**
   * The blocks answered, focus first, then nearest first.
   */
  readonly blocks: ReadonlySet<string>;
  /**
   * The focus blocks the board holds, with everything a frame or group among them holds; empty
   * for a read of the whole board.
   */
  readonly focus: ReadonlySet<string>;
  /**
   * How many connectors from the focus each block is at the fewest; null for the whole board.
   */
  readonly distance: ReadonlyMap<string, number> | null;
  /**
   * The focus ids the board does not hold.
   */
  readonly missing: readonly string[];
}

/**
 * Every block block `id` holds at any depth, as the index reads the board.
 */
export function heldBy(index: RelationshipIndex, id: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>([id]);
  const waiting = [id];
  for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
    for (const child of index.childrenOf(at)) {
      if (seen.has(child)) continue;
      seen.add(child);
      found.push(child);
      waiting.push(child);
    }
  }
  return found;
}

/**
 * The blocks next to block `id` along its connectors, `direction` from it.
 */
function neighborsOf(
  index: RelationshipIndex,
  id: string,
  direction: RelationshipQuery["direction"],
): string[] {
  if (direction === "in") return index.graph.incomers(id);
  if (direction === "out") return index.graph.outgoers(id);
  return [...new Set([...index.graph.outgoers(id), ...index.graph.incomers(id)])];
}

/**
 * The blocks `query` answers, from the index.
 */
export function regionOf(index: RelationshipIndex, query: RelationshipQuery): Region {
  if (query.focus === null) {
    const all = new Set<string>();
    for (const block of index.blocks()) all.add(block.id);
    return { blocks: all, focus: new Set(), distance: null, missing: [] };
  }
  const missing = query.focus.filter((id) => index.block(id) === undefined);
  const focus = new Set<string>();
  for (const id of query.focus) {
    if (index.block(id) === undefined) continue;
    focus.add(id);
    for (const held of heldBy(index, id)) focus.add(held);
  }
  const distance = new Map<string, number>();
  for (const id of focus) distance.set(id, 0);
  let ring = [...focus];
  // Breadth first, one ring of blocks per connector followed, so each block keeps its fewest.
  for (let level = 1; level <= query.depth && ring.length > 0; level++) {
    const next: string[] = [];
    for (const id of ring) {
      for (const neighbor of neighborsOf(index, id, query.direction)) {
        if (distance.has(neighbor) || index.block(neighbor) === undefined) continue;
        distance.set(neighbor, level);
        next.push(neighbor);
      }
    }
    ring = next;
  }
  return { blocks: new Set(distance.keys()), focus, distance, missing };
}

/**
 * The frames and groups holding block `id`, nearest first, as the index reads the board.
 */
export function holdersOf(index: RelationshipIndex, id: string): readonly IndexedBlock[] {
  return index.holders(id);
}

/**
 * `blocks` with every frame and group holding one of them, each once.
 */
export function withHolders(index: RelationshipIndex, blocks: Iterable<string>): Set<string> {
  const shown = new Set<string>();
  for (const id of blocks) {
    shown.add(id);
    for (const holder of holdersOf(index, id)) {
      if (shown.has(holder.id)) break;
      shown.add(holder.id);
    }
  }
  return shown;
}

/**
 * Whether block `id` is written as a subgraph: a frame or a group, the only kinds the board lets
 * hold others, so a block's frame as the index reads it is always one of these.
 */
export function isContainer(index: RelationshipIndex, id: string): boolean {
  const block = index.block(id);
  return block !== undefined && holdsOthers(block.kind);
}

/**
 * The connectors between two blocks of `blocks`, each once: for a read of the whole board every
 * one, else those found from each block's own connectors.
 */
export function linksAmong(
  index: RelationshipIndex,
  blocks: ReadonlySet<string>,
  whole: boolean,
): string[] {
  if (whole) {
    const all: string[] = [];
    for (const connector of index.connectors()) {
      const { from, to } = connector;
      // A block of a kind this build cannot read has no entry, so a link to it is not drawn.
      if (connector.state !== "link" || from === null || to === null) continue;
      if (blocks.has(from) && blocks.has(to)) all.push(connector.id);
    }
    return all;
  }
  const found = new Set<string>();
  for (const id of blocks) {
    for (const edge of index.graph.connectedEdges(id)) {
      const ends = index.graph.edge(edge);
      if (ends !== undefined && blocks.has(ends.from) && blocks.has(ends.to)) found.add(edge);
    }
  }
  return [...found];
}
