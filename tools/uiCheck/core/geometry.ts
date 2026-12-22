/**
 * @module
 * Rectangle arithmetic for the rendered checks: a box as the browser reports it (x, y, width,
 * height in CSS pixels), and the questions the rules ask of two boxes: do they meet, by how much,
 * does one hold the other, and how far does one reach past another. Nothing here touches a page,
 * so every rule that reads geometry is tested without a browser.
 */

/**
 * A rectangle in CSS pixels, from the top left of the viewport.
 */
export interface BoxRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * How far a box reaches past the four sides of another, in CSS pixels; zero where it does not.
 */
export interface Overreach {
  readonly start: number;
  readonly end: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * The right edge of a box.
 */
export function rightOf(box: BoxRect): number {
  return box.x + box.w;
}

/**
 * The bottom edge of a box.
 */
export function bottomOf(box: BoxRect): number {
  return box.y + box.h;
}

/**
 * The area of a box; zero for a box with no width or height.
 */
export function areaOf(box: BoxRect): number {
  return Math.max(0, box.w) * Math.max(0, box.h);
}

/**
 * The box two boxes share, or null when they do not meet over any area.
 */
export function intersection(left: BoxRect, right: BoxRect): BoxRect | null {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const w = Math.min(rightOf(left), rightOf(right)) - x;
  const h = Math.min(bottomOf(left), bottomOf(right)) - y;
  if (w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

/**
 * Whether `outer` holds `inner` whole, allowing `tolerance` pixels on each side for rounding.
 */
export function contains(outer: BoxRect, inner: BoxRect, tolerance = 0.5): boolean {
  return inner.x >= outer.x - tolerance && inner.y >= outer.y - tolerance &&
    rightOf(inner) <= rightOf(outer) + tolerance &&
    bottomOf(inner) <= bottomOf(outer) + tolerance;
}

/**
 * How far `inner` reaches past each side of `outer`. A side it stays inside reads zero.
 */
export function overreach(outer: BoxRect, inner: BoxRect): Overreach {
  return {
    start: Math.max(0, outer.x - inner.x),
    end: Math.max(0, rightOf(inner) - rightOf(outer)),
    top: Math.max(0, outer.y - inner.y),
    bottom: Math.max(0, bottomOf(inner) - bottomOf(outer)),
  };
}

/**
 * The largest of the four distances in an overreach.
 */
export function largestOverreach(reach: Overreach): number {
  return Math.max(reach.start, reach.end, reach.top, reach.bottom);
}

/**
 * A box grown by `amount` pixels on every side (shrunk for a negative amount, never below zero).
 */
export function expand(box: BoxRect, amount: number): BoxRect {
  const w = Math.max(0, box.w + amount * 2);
  const h = Math.max(0, box.h + amount * 2);
  return { x: box.x - amount, y: box.y - amount, w, h };
}

/**
 * The distance between the centers of two boxes.
 */
export function centerDistance(left: BoxRect, right: BoxRect): number {
  const dx = left.x + left.w / 2 - (right.x + right.w / 2);
  const dy = left.y + left.h / 2 - (right.y + right.h / 2);
  return Math.hypot(dx, dy);
}

/**
 * Whether a box has an area worth checking: at least one pixel each way.
 */
export function isDrawn(box: BoxRect): boolean {
  return box.w >= 1 && box.h >= 1;
}

/**
 * A short description of a box for a finding: `120x36 at 8,12`.
 */
export function describeBox(box: BoxRect): string {
  const round = (value: number) => Math.round(value * 10) / 10;
  return `${round(box.w)}x${round(box.h)} at ${round(box.x)},${round(box.y)}`;
}
