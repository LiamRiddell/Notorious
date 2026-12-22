/**
 * @module
 * Geometry every package shares: rectangles compared, a point inside one, its middle, and the
 * distance from a point to a segment. Hit testing, connector routing and pen strokes call these on
 * every pointer move and every frame of a drag, so none of them allocates but `centerOf`, whose
 * answer is a point, and the segment distance takes plain numbers, so the shape of the caller's
 * point never reaches it.
 */

/**
 * A point: any value with numbers at `x` and `y`.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * A rectangle: its top left corner at `x` and `y`, its width `w` and its height `h`.
 */
export interface Rect extends Point {
  readonly w: number;
  readonly h: number;
}

/**
 * Whether two rectangles are the same: the same corner and the same size, compared exactly.
 *
 * A rectangle is the same as itself, and two missing rectangles (`null`) are the same; a missing one
 * is never the same as one that is there. A rectangle holding NaN is the same only as itself, since
 * NaN equals nothing, and zero and negative zero count as equal.
 *
 * @param one A rectangle, or null.
 * @param other Another, or null.
 * @returns True when both are null, or both hold equal numbers at all four places.
 */
export function sameRect(one: Rect | null, other: Rect | null): boolean {
  if (one === other) return true;
  if (one === null || other === null) return false;
  return one.x === other.x && one.y === other.y && one.w === other.w && one.h === other.h;
}

/**
 * Whether a point lies inside a rectangle, its edges included.
 *
 * A rectangle with a negative width or height holds no point, and a point or a rectangle holding
 * NaN is never inside, since every comparison with NaN is false.
 *
 * @param rect The rectangle.
 * @param point The point.
 * @returns True when the point is on or within all four edges.
 */
export function containsPoint(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y &&
    point.y <= rect.y + rect.h;
}

/**
 * The middle of a rectangle.
 *
 * @param rect The rectangle.
 * @returns A new point halfway along its width and halfway down its height.
 */
export function centerOf(rect: Rect): Point {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

/**
 * The distance from a point to the segment between two others, given as plain numbers so the
 * helper stays monomorphic whatever objects the caller's points are.
 *
 * A segment whose ends meet is a point, and the distance is to it. A coordinate that is NaN gives
 * NaN, and an infinite one gives an infinite or NaN distance, never a finite wrong one.
 *
 * @param x The point's x.
 * @param y The point's y.
 * @param startX The segment's first end, x.
 * @param startY The segment's first end, y.
 * @param endX The segment's other end, x.
 * @param endY The segment's other end, y.
 * @returns The distance to the nearest point of the segment, 0 when the point lies on it.
 */
export function segmentDistance(
  x: number,
  y: number,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): number {
  const alongX = endX - startX;
  const alongY = endY - startY;
  const lengthSquared = alongX * alongX + alongY * alongY;
  // How far along the segment the nearest point is, from 0 at its start to 1 at its end.
  const share = lengthSquared === 0
    ? 0
    : Math.max(0, Math.min(1, ((x - startX) * alongX + (y - startY) * alongY) / lengthSquared));
  return Math.hypot(x - (startX + share * alongX), y - (startY + share * alongY));
}
