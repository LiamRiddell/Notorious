/**
 * @module
 * What `board.block.overlaps` answers (#505, ADR-0137): the pairs of blocks whose boxes overlap,
 * read from the whole board, as React Flow's intersections example finds the nodes a node
 * overlaps. A block and the frame or group that holds it, at any depth, are not a pair, since a
 * frame holds what lies on it. Given `ids`, only the pairs with one of those blocks in them.
 */
import { MAX_OVERLAP_PAIRS, overlappingPairs } from "@notorious/model/blocks";
import type { BlocksMessage } from "@notorious/protocol";
import {
  FIELDS,
  list,
  MAX_LAYOUT_BLOCKS,
  object,
  optional,
  type RequestAnswer,
} from "@notorious/commands";

/**
 * The input of `board.block.overlaps`: the blocks to find overlaps of, every block unless given.
 */
export const OVERLAPS_INPUT = object({
  ids: optional(
    list(FIELDS.block, {
      min: 1,
      max: MAX_LAYOUT_BLOCKS,
      unique: true,
      description: "The blocks to find what overlaps; every block on the board unless given",
    }),
  ),
});

/**
 * Whether one of two blocks holds the other at any depth, read from each block's `parent`.
 */
function holds(
  parents: ReadonlyMap<string, string | null>,
): (one: string, other: string) => boolean {
  const holdsBlock = (holder: string, block: string): boolean => {
    const seen = new Set<string>();
    for (
      let parent = parents.get(block);
      typeof parent === "string";
      parent = parents.get(parent)
    ) {
      if (parent === holder) return true;
      if (seen.has(parent)) return false;
      seen.add(parent);
    }
    return false;
  };
  return (one, other) => holdsBlock(one, other) || holdsBlock(other, one);
}

/**
 * What `board.block.overlaps` answers for `input`, from a read of the whole board: each pair of
 * overlapping blocks as two ids, in the board's order, at most `MAX_OVERLAP_PAIRS`, and `more`
 * when there were others. A block named that the board does not hold is refused as missing.
 */
export function overlapsAnswer(
  input: { readonly ids?: readonly string[] },
  reply: BlocksMessage,
): RequestAnswer {
  const parents = new Map(reply.blocks.map((block) => [block.id, block.parent]));
  for (const id of input.ids ?? []) {
    if (!parents.has(id)) return { ok: false, code: "missing", message: `ids: no block ${id}` };
  }
  const { pairs, more } = overlappingPairs(reply.blocks, {
    ...(input.ids === undefined ? {} : { among: new Set(input.ids) }),
    skip: holds(parents),
    most: MAX_OVERLAP_PAIRS,
  });
  return { ok: true, value: { pairs, more } };
}
