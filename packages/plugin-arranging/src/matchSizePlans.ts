/**
 * @module
 * How `board.block.match_size` plans against a board (design specification 4.21, #1737): every
 * block after the first in `ids` takes the first's width, its height, or both, each resized as
 * `board.block.resize` resizes it (a group scales what it holds, an embedded link card keeps its
 * proportions), as one change. A block already that size is left out, so nothing to change sends
 * no change.
 */
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, type PlanBoard, planResize, planResizeKept } from "@notorious/commands";

/**
 * Which of the first block's sides the others take.
 */
export const MATCH_DIMENSIONS = Object.freeze(["width", "height", "both"] as const);

/**
 * One of MATCH_DIMENSIONS.
 */
export type MatchDimension = (typeof MATCH_DIMENSIONS)[number];

/**
 * The edits that give every block after the first the first's `dimension`; refused `missing` for
 * a block that is not there.
 */
export function planMatchSize(
  ids: readonly string[],
  dimension: MatchDimension,
  board: PlanBoard,
): BoardOperation[] {
  const [first, ...rest] = ids;
  const model = first === undefined ? undefined : board.block(first);
  if (model === undefined) throw new CommandError("missing", `ids: no block ${first ?? ""}`);
  const edits: BoardOperation[] = [];
  for (const id of rest) {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    const w = dimension === "height" ? block.w : model.w;
    const h = dimension === "width" ? block.h : model.h;
    if (w === block.w && h === block.h) continue;
    edits.push(...(planResizeKept(board, id, w) ?? planResize(board, id, w, h)));
  }
  return edits;
}
