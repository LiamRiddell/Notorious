/**
 * @module
 * Style declarations more than one kind takes alike, declared once so the kinds that share a
 * field allow the same values (style.ts). A kind's definition lists the ones it takes.
 */
import type { NumberDeclaration } from "./style.ts";

/**
 * An opacity of the block's shape (its fill or its border), from 0 to 1 in hundredths, opaque
 * by default.
 */
export const OPACITY_SHAPE: NumberDeclaration = Object.freeze({
  type: "number",
  group: "shape",
  minimum: 0,
  maximum: 1,
  step: 0.01,
  auto: false,
  default: 1,
});

/**
 * An opacity of the block's text, from 0 to 1 in hundredths, opaque by default.
 */
export const OPACITY_TEXT: NumberDeclaration = Object.freeze({
  ...OPACITY_SHAPE,
  group: "text",
});

/**
 * The border widths the Thickness slider steps through, in board units (#216): the reference
 * whiteboard's slider stops, from a hairline to a heavy rule. A stored width between them (an
 * agent's 5) is kept as it is and shown at the nearest stop.
 */
export const BORDER_WIDTHS: readonly number[] = Object.freeze([1, 2, 3, 4, 6, 8, 12, 16, 24]);
