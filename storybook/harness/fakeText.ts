/**
 * @module
 * The fake board's `board.text.scale` (ADR-0079), as the core plans it: a text block's type size
 * scaled by the factor, rounded to a tenth and held from 1 to 1,000, and its box scaled by the
 * factor that size lands on, about the anchor kept in place.
 */
import type { SceneBlock } from "@notorious/canvas";
import { blockDefinition, resolveStyle, scaledFontSize } from "@notorious/model/blocks";

/**
 * How far along each side each anchor sits, from the left and from the top.
 */
const ANCHORS = new Map<string, { readonly x: number; readonly y: number }>([
  ["top-left", { x: 0, y: 0 }],
  ["top-right", { x: 1, y: 0 }],
  ["bottom-right", { x: 1, y: 1 }],
  ["bottom-left", { x: 0, y: 1 }],
  ["center", { x: 0.5, y: 0.5 }],
]);

/**
 * A text block scaled by `factor` about `anchor` (top-left when undefined), or why not.
 */
export function scaledText(
  block: SceneBlock,
  factor: unknown,
  anchor: unknown,
): SceneBlock | string {
  const definition = blockDefinition(block.kind);
  if (definition === undefined || definition.resize !== "width-or-scale") {
    return "bad_block";
  }
  const place = ANCHORS.get(anchor === undefined ? "top-left" : String(anchor));
  if (place === undefined || typeof factor !== "number") return "not a scale";
  const size = resolveStyle(definition, block.style).fontSize;
  if (typeof size !== "number") return "bad_block";
  const next = scaledFontSize(size, factor);
  if (next === undefined) return "not a scale";
  const kept = next / size;
  const w = Math.max(definition.minimumSize.w, block.w * kept);
  const h = Math.max(definition.minimumSize.h, block.h * kept);
  return {
    ...block,
    x: block.x + (block.w - w) * place.x,
    y: block.y + (block.h - h) * place.y,
    w,
    h,
    style: Object.freeze({ ...block.style, fontSize: next }),
  };
}
