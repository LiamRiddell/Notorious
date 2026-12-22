/// <reference lib="dom" />
/**
 * @module
 * The arithmetic of the layout shift plays (#3450): a box's rectangle as the page lays it out, and
 * how far two readings of it differ. The tolerance is float noise, never a pixel.
 */

/**
 * How far a rectangle may differ before and after, in pixels: float noise, not a pixel.
 */
export const SHIFT_TOLERANCE = 0.01;

/**
 * A rectangle as the page lays it out.
 */
export interface Rectangle {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The rectangle of `element`.
 */
export function rectangleOf(element: Element): Rectangle {
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, width: box.width, height: box.height };
}

/**
 * The first rectangle's difference from the second: the largest of the four edges' gaps, in pixels,
 * or Infinity when either is not a finite rectangle.
 */
export function shiftBetween(before: Rectangle, after: Rectangle): number {
  const gaps = [
    Math.abs(before.left - after.left),
    Math.abs(before.top - after.top),
    Math.abs(before.width - after.width),
    Math.abs(before.height - after.height),
  ];
  return gaps.every(Number.isFinite) ? Math.max(...gaps) : Number.POSITIVE_INFINITY;
}
