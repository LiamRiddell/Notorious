/**
 * @module
 * The board's rule for a block's parent: a parent that is missing, not a frame, or part of a loop
 * is dropped, and a loop is broken at its smallest id, the same on every replica.
 */
import type { Block } from "./blocks/block.ts";
import { holdsBlocks } from "./blocks/registry.ts";

/**
 * Drops parents that are missing, not frames, or part of a loop.
 */
export function settleParents(blocks: Map<string, Block>): Map<string, Block> {
  const drop = new Set<string>();
  for (const [id, block] of blocks) {
    if (block.parent === null) continue;
    const parent = blocks.get(block.parent);
    if (parent === undefined || !holdsBlocks(parent.kind)) drop.add(id);
  }
  // Walk each chain; a chain that comes back to a block it passed is a loop.
  const done = new Set<string>();
  for (const start of blocks.keys()) {
    const path: string[] = [];
    const onPath = new Set<string>();
    let at: string | null = start;
    while (at !== null && !done.has(at) && !onPath.has(at)) {
      path.push(at);
      onPath.add(at);
      const block = blocks.get(at);
      at = block === undefined || drop.has(at) ? null : block.parent;
    }
    if (at !== null && onPath.has(at)) {
      const [smallest] = path.slice(path.indexOf(at)).sort();
      if (smallest !== undefined) drop.add(smallest);
    }
    for (const id of path) done.add(id);
  }
  for (const id of drop) {
    const block = blocks.get(id);
    if (block !== undefined) blocks.set(id, { ...block, parent: null });
  }
  return blocks;
}
