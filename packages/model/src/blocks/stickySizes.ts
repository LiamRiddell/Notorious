/**
 * @module
 * A sticky's shapes and sizes (#43, #116, ADR-0116): a square, and a rectangle half again as wide,
 * each at S, M or L. They are the core's, beside the sticky colors of the palette, since the
 * board's own paste (`board.clipboard.paste`) takes a sticky's size and color in its input and
 * plans its stickies with them whichever plugins are on; the sticky's definition, which starts a
 * sticky at S square, is the stickies plugin's (#1544, ADR-0384).
 */
import type { StickyShape } from "@notorious/protocol";
import type { Size } from "./definition.ts";

/**
 * How many times wider than high each sticky shape is (#116, ADR-0116): a square, and a
 * rectangle half again as wide, near the reference whiteboard's.
 */
export const STICKY_SHAPE_RATIOS: Readonly<Record<StickyShape, number>> = Object.freeze({
  square: 1,
  rectangle: 1.5,
});

/**
 * A sticky's sizes, S, M and L, as their heights in board units (ADR-0116); each shape's width
 * is its height times its ratio.
 */
export const STICKY_SIZE_HEIGHTS = Object.freeze({ S: 200, M: 300, L: 400 } as const);

/**
 * One sticky size's name.
 */
export type StickySizeName = keyof typeof STICKY_SIZE_HEIGHTS;

/**
 * The sticky sizes' names, smallest first (#43).
 */
export const STICKY_SIZE_NAMES: readonly StickySizeName[] = Object.freeze(["S", "M", "L"]);

/**
 * The size name a sticky's box is exactly, for its shape, or null for a box no size is (one
 * resized by hand).
 */
export function stickySizeNameOf(
  shape: StickyShape,
  box: Readonly<Pick<Size, "w" | "h">>,
): StickySizeName | null {
  return STICKY_SIZE_NAMES.find((name) => {
    const size = stickySize(shape, name);
    return size.w === box.w && size.h === box.h;
  }) ?? null;
}

/**
 * A sticky's size in board units for its shape and size name: S square is 200 by 200.
 */
export function stickySize(shape: StickyShape, size: StickySizeName): Size {
  const h = STICKY_SIZE_HEIGHTS[size];
  return Object.freeze({ w: h * STICKY_SHAPE_RATIOS[shape], h });
}

/**
 * The shape a sticky's box is nearest, from its proportions: a rectangle from a fifth wider than
 * high, a square below. What a sticky stored before shapes reads as when it has none.
 */
export function stickyShapeOfSize(size: Readonly<Pick<Size, "w" | "h">>): StickyShape {
  return size.h > 0 && size.w / size.h >= 1.25 ? "rectangle" : "square";
}
