/**
 * @module
 * What `board.block.measure` answers (#164, ADR-0219): the gaps, in whole board units, between
 * the box round some blocks and another block's box, as the person sees them with Alt held over
 * a block. `dx` is the gap across and `dy` up and down, each 0 where the boxes overlap or touch.
 * Nothing on the board changes.
 */
import { boxGaps } from "@notorious/model/blocks";
import type { BlocksMessage } from "@notorious/protocol";
import { FIELDS, list, MAX_LAYOUT_BLOCKS, object, type RequestAnswer } from "@notorious/commands";

/**
 * The input of `board.block.measure`: the blocks measured from, as a selection, and the block
 * measured to.
 */
export const MEASURE_INPUT = object({
  ids: list(FIELDS.block, {
    min: 1,
    max: MAX_LAYOUT_BLOCKS,
    unique: true,
    description: "The blocks to measure from, as one box round them",
  }),
  to: FIELDS.block,
});

/**
 * What `board.block.measure` answers for `input` from a read of the whole board: `{ dx, dy }`
 * between the box round `ids` and the box of `to`. A block the board does not hold is refused as
 * missing, and `to` among `ids` as invalid.
 */
export function measureAnswer(
  input: { readonly ids: readonly string[]; readonly to: string },
  reply: BlocksMessage,
): RequestAnswer {
  const boxes = new Map(reply.blocks.map((block) => [block.id, block]));
  for (const id of [...input.ids, input.to]) {
    if (!boxes.has(id)) return { ok: false, code: "missing", message: `no block ${id}` };
  }
  if (input.ids.includes(input.to)) {
    return { ok: false, code: "invalid", message: "to: a block cannot be measured to itself" };
  }
  const from = input.ids.flatMap((id) => boxes.get(id) ?? []);
  const left = Math.min(...from.map((box) => box.x));
  const top = Math.min(...from.map((box) => box.y));
  const right = Math.max(...from.map((box) => box.x + box.w));
  const bottom = Math.max(...from.map((box) => box.y + box.h));
  const target = boxes.get(input.to);
  if (target === undefined) return { ok: false, code: "missing", message: `no block ${input.to}` };
  const gaps = boxGaps({ x: left, y: top, w: right - left, h: bottom - top }, target);
  return { ok: true, value: gaps };
}
