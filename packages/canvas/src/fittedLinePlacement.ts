/**
 * @module
 * Where the lines of text fitted inside a block go (a sticky's, a shape's text box), split out of
 * `blockSprite.ts` so that file stays under its size cap.
 */
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { TextStyle } from "./blocks/styleLook.ts";
import type { TextFit } from "./textFit.ts";
import { TextLines } from "./textLayout.ts";

/**
 * The lines of text fitted inside the block's box (a sticky, #106), `inset` in from its edges,
 * at the size they were fitted at, placed down the room as the body's vertical alignment says.
 * Text that does not fit starts at the top and its last line fades.
 */
export function fittedLinePlacement(
  block: SceneBlock,
  body: TextStyle,
  fit: TextFit & { readonly text: string },
  inset: number,
): {
  readonly lines: TextLines;
  readonly lineHeight: number;
  readonly top: number;
  readonly inset: number;
  readonly fadeFrom: number;
  readonly halfLeading: boolean;
} {
  const lineHeight = Number.isFinite(fit.lineHeight) && fit.lineHeight > 0 ? fit.lineHeight : 1;
  const layout = {
    lines: fit.lines,
    lineHeight,
    w: block.w,
    h: block.h,
    cut: false,
    broken: false,
  };
  const lines = new TextLines(fit.text, layout);
  const room = Math.max(0, block.h - inset * 2 - lines.count * lineHeight);
  const shift = !fit.fits || body.verticalAlign === "top"
    ? 0
    : body.verticalAlign === "bottom"
    ? room
    : room / 2;
  return {
    lines,
    lineHeight,
    top: inset + shift,
    inset,
    fadeFrom: fit.fits ? Number.MAX_SAFE_INTEGER : lines.count - 1,
    // The card sets these lines with `line-height`, its glyphs in the middle of each (#1419).
    halfLeading: true,
  };
}
