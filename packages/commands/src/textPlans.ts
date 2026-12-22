/**
 * @module
 *
 * The text block's own verb (ADR-0079): `board.text.scale` scales a text block whole, its box
 * and its type size by one factor, as a corner handle does, keeping one corner or its center
 * where it is. The type size is rounded to a tenth and held from 1 to 1,000, and the box follows
 * the size it lands on, so the text wraps exactly as it did. It is one change and one undo step:
 * a move, a resize and a style edit together.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["board.text.scale: id, factor, anchor"] --> KIND["A kind that scales its type?"]
 *   KIND --> SIZE["scaledFontSize: a tenth, 1 to 1,000"]
 *   SIZE --> BOX["Box times the size's own factor, about the anchor"]
 *   BOX --> EDITS["move, resize, style: one change"]
 * ```
 */
import { roundToHundredths } from "@notorious/common";
import type { Board } from "@notorious/model";
import {
  type Block,
  blockDefinition,
  resolveStyle,
  scaledFontSize,
  type Size,
} from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * The point of a text block that stays where it is while it scales: a corner, or its center.
 */
export const SCALE_ANCHORS = Object.freeze(
  ["top-left", "top-right", "bottom-right", "bottom-left", "center"] as const,
);

/**
 * One point a scale keeps in place.
 */
export type ScaleAnchor = (typeof SCALE_ANCHORS)[number];

/**
 * How far along each side the anchor sits, from the left and from the top.
 */
const ANCHOR_PLACE: Readonly<Record<ScaleAnchor, { readonly x: number; readonly y: number }>> =
  Object.freeze({
    "top-left": { x: 0, y: 0 },
    "top-right": { x: 1, y: 0 },
    "bottom-right": { x: 1, y: 1 },
    "bottom-left": { x: 0, y: 1 },
    "center": { x: 0.5, y: 0.5 },
  });

/**
 * The type size a block of a kind that scales its type has now; refused `missing` for no such
 * block and `bad_block` for a kind whose corners do not scale its type.
 */
function scalableSize(id: string, board: Board): { size: number; block: Block } {
  const block = board.block(id);
  if (block === undefined) throw new CommandError("missing", `id: no block ${id}`);
  const definition = blockDefinition(block.kind);
  if (definition === undefined || definition.resize !== "width-or-scale") {
    const noun = definition?.noun.indefinite ?? "this block";
    throw new CommandError("bad_block", `id: ${id} is ${noun}, whose type does not scale`);
  }
  const size = resolveStyle(definition, block.style).fontSize;
  if (typeof size !== "number") {
    throw new CommandError("bad_block", `id: ${id} has no type size to scale`);
  }
  return { size, block };
}

/**
 * The edits that scale text block `id` by `factor` about `anchor`: its type size scaled and
 * rounded to a tenth, held from 1 to 1,000, and its box scaled by the factor that size truly
 * lands on, never below the kind's smallest size. Nothing when the size does not change.
 */
export function planScale(
  input: { readonly id: string; readonly factor: number; readonly anchor: ScaleAnchor },
  board: Board,
): BoardOperation[] {
  const { size, block } = scalableSize(input.id, board);
  const next = scaledFontSize(size, input.factor);
  if (next === undefined) throw new CommandError("invalid", "factor: a number above 0");
  if (next === size) return [];
  const minimum: Size = blockDefinition(block.kind)?.minimumSize ?? { w: 1, h: 1 };
  // The box follows the size the type lands on, so a clamped or rounded size keeps its wrapping.
  const factor = next / size;
  const w = Math.max(minimum.w, roundToHundredths(block.w * factor));
  const h = Math.max(minimum.h, roundToHundredths(block.h * factor));
  const place = ANCHOR_PLACE[input.anchor];
  const x = roundToHundredths(block.x + (block.w - w) * place.x);
  const y = roundToHundredths(block.y + (block.h - h) * place.y);
  return [
    { action: "move", id: input.id, x, y },
    { action: "resize", id: input.id, w, h },
    { action: "style", id: input.id, style: Object.freeze({ fontSize: next }) },
  ];
}
