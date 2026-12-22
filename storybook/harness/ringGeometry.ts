/**
 * @module
 * The measurements behind a focus ring check (#1720, design specification 4.1): whether a ring is
 * whole, the box it reaches, and the layers of a computed `box-shadow`. They take plain boxes, so
 * the check that no ring is cut at the window's edge is the same under a test as in a story.
 */

/**
 * A box by its four sides.
 */
export interface Sides {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * How far a side may miss by and still count as inside: a tenth of a pixel, for rounding.
 */
const SLACK = 0.1;

/**
 * Whether `box` lies inside `outer`, to a tenth of a pixel. A box with a side that is not a number
 * is never inside.
 */
export function fitsWithin(box: Sides, outer: Sides): boolean {
  const sides = [box.left, box.top, box.right, box.bottom, outer.left, outer.top, outer.right];
  if (![...sides, outer.bottom].every(Number.isFinite)) return false;
  return box.left >= outer.left - SLACK && box.top >= outer.top - SLACK &&
    box.right <= outer.right + SLACK && box.bottom <= outer.bottom + SLACK;
}

/**
 * `box` grown by `reach` on every side: where an outer ring of that reach is drawn.
 */
export function grownBy(box: Sides, reach: number): Sides {
  return {
    left: box.left - reach,
    top: box.top - reach,
    right: box.right + reach,
    bottom: box.bottom + reach,
  };
}

/**
 * The layers of a computed `box-shadow`, split at the commas between them (never at the commas
 * inside a color).
 */
export function shadowLayers(shadow: string): string[] {
  return shadow.split(/,(?![^(]*\))/).map((part) => part.trim()).filter((part) => part !== "");
}
