/**
 * @module
 * Reading a part drawn on the scene's overlay canvas from its pixels (#3615): the resize handle's
 * diameter and the halo's width. Each reader takes `alphaAt(x, y)`, the alpha from 0 to 255 at a
 * point of the canvas in CSS pixels, so it is tested on synthetic discs and rings without a canvas.
 */

/**
 * A function that answers the alpha, from 0 to 255, at a point of the canvas in CSS pixels.
 */
export type AlphaAt = (x: number, y: number) => number;

/**
 * The alpha at or above which a pixel is the handle's own fill or stroke and not its soft drop
 * shadow.
 */
export const SOLID_ALPHA = 230;

/**
 * How far from a point a reading looks for the edge of a part, in CSS pixels.
 */
export const READ_REACH = 120;

/**
 * How far a run advances for each look, in CSS pixels.
 */
const RUN_STEP = 0.25;

/**
 * How far solid pixels run from a point along a diagonal in the direction `direction` (1 toward the
 * bottom right, -1 toward the top left), in CSS pixels along each axis, stopping at the first point
 * that is not solid. 0 for a point that is not finite.
 */
export function solidRun(
  alphaAt: AlphaAt,
  x: number,
  y: number,
  direction: 1 | -1,
): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
  let reach = 0;
  while (
    reach < READ_REACH &&
    alphaAt(x + direction * reach, y + direction * reach) >= SOLID_ALPHA
  ) {
    reach += RUN_STEP;
  }
  return reach;
}

/**
 * The diameter, in whole CSS pixels, of the disc whose center is at (`x`, `y`) or within a pixel of
 * it: the solid run along the diagonal through the point, read both ways so the center's own error
 * cancels, multiplied by the square root of two (a diagonal across a circle is its diameter, and
 * the run counts each axis once). 0 when nothing solid is there.
 */
export function discDiameter(alphaAt: AlphaAt, x: number, y: number): number {
  const across = solidRun(alphaAt, x, y, 1) + solidRun(alphaAt, x, y, -1);
  return Math.round(across * Math.SQRT2);
}

/**
 * How many CSS pixels the overlay draws, without a gap, straight out to the right from the pixel
 * `edge` on the row `row`: the ring's width plus the edge line's pixel. 0 for a point that is not
 * finite or where nothing is drawn.
 */
export function ringWidth(alphaAt: AlphaAt, edge: number, row: number): number {
  if (!Number.isFinite(edge) || !Number.isFinite(row)) return 0;
  const start = Math.round(edge);
  let width = 0;
  while (width < READ_REACH && alphaAt(start + width, row) > 0) width++;
  return width;
}
