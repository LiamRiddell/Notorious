/**
 * @module
 * A text block drawn far out (#1743, text.md sections 18 and 19): one bar for each line of its text,
 * in the text's color, as long as the line would be and never past the block's room, so a paragraph
 * far away still reads as a paragraph and a heading as one short bar. Each bar is 40% of its line's
 * height, centered in the line, the share the single bar had; a blank line has none. The lines are
 * the lines the block draws close up (`freeLinePlacement`), wrapped at its width when that is
 * fixed, and the bars are rects in the block's own Graphics, so they cost no texture. At most
 * MAX_FAR_BARS are drawn, so a block of a million lines never costs more than a screenful.
 */
import { freeLinePlacement } from "./blockSprite/lineLayout.ts";
import { type SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { ShapePen, TextStyle } from "./blocks/drawing.ts";
import { TEXT_INSET } from "@notorious/model/blocks";

/**
 * The share of a line's height its bar covers.
 */
export const FAR_BAR_SHARE = 0.4;

/**
 * The share of the type size one character of a line is as wide, which sets how long its bar is.
 */
const CHARACTER_SHARE = 0.55;

/**
 * The most bars drawn for one block.
 */
export const MAX_FAR_BARS = 200;

/**
 * One bar, in board units from the block's corner.
 */
export interface FarBar {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The bars of `block`'s lines drawn in `body`, `widthMode` deciding whether its lines wrap: none
 * for a block with no text or no usable size.
 */
export function textFarBars(
  block: SceneBlock,
  body: TextStyle,
  widthMode: "auto" | "fixed",
): FarBar[] {
  if (block.text === "" || !(Number.isFinite(body.fontSize) && body.fontSize > 0)) return [];
  const placed = freeLinePlacement(block, body, widthMode);
  const room = Math.max(0, block.w - TEXT_INSET.x * 2);
  const bars: FarBar[] = [];
  const count = Math.min(placed.lines.count, MAX_FAR_BARS);
  for (let index = 0; index < count; index++) {
    const characters = (placed.lines.line(index)?.text ?? "").trimEnd().length;
    if (characters === 0) continue;
    const height = placed.lineHeight * FAR_BAR_SHARE;
    bars.push({
      x: TEXT_INSET.x,
      y: placed.top + index * placed.lineHeight + (placed.lineHeight - height) / 2,
      w: Math.min(room, characters * body.fontSize * CHARACTER_SHARE),
      h: height,
    });
  }
  return bars;
}

/**
 * Draws the bars of `block`'s lines into `card`, in the text's `color` at its `alpha`.
 */
export function drawTextFarBars(
  card: ShapePen,
  block: SceneBlock,
  body: TextStyle,
  widthMode: "auto" | "fixed",
): void {
  for (const bar of textFarBars(block, body, widthMode)) {
    card.rect(bar.x, bar.y, bar.w, bar.h).fill({ color: body.color, alpha: body.alpha });
  }
}
