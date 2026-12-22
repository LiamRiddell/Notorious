/**
 * @module
 * The geometry of a turned block (ADR-0104): a rectangle stored unturned, drawn turned by its
 * angle clockwise about its center. The canvas draws, hits, snaps and selects by it, and the
 * board's `board.selection.area` selects by it, so a press, a marquee and an agent agree. The
 * board's y axis points down, so a positive angle turns clockwise on screen.
 *
 * ```mermaid
 * flowchart LR
 *   RECT["Stored box + angle"] --> CORNERS["turnedCorners"]
 *   CORNERS --> BOUNDS["turnedBounds: the index, snapping"]
 *   CORNERS --> AREA["polygonInArea, coveredByArea: the marquee"]
 *   RECT --> UNTURN["unturnPoint: a press, into the box's own frame"]
 * ```
 */

/**
 * A point on the board.
 */
export interface TurnPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * A rectangle on the board, as stored: unturned.
 */
export interface TurnRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Whether an angle turns anything: a finite angle that is not a whole number of turns.
 */
export function turns(degrees: number | undefined): degrees is number {
  return degrees !== undefined && Number.isFinite(degrees) && degrees % 360 !== 0;
}

/**
 * `point` turned `degrees` clockwise about `center`.
 */
export function turnPoint(point: TurnPoint, center: TurnPoint, degrees: number): TurnPoint {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
}

/**
 * The middle of a rectangle.
 */
export function centerOf(rect: TurnRect): TurnPoint {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

/**
 * A rectangle's four corners turned `degrees` about its middle, from its top left clockwise.
 */
export function turnedCorners(rect: TurnRect, degrees: number): TurnPoint[] {
  const corners = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.w, y: rect.y },
    { x: rect.x + rect.w, y: rect.y + rect.h },
    { x: rect.x, y: rect.y + rect.h },
  ];
  if (!turns(degrees)) return corners;
  const center = centerOf(rect);
  return corners.map((corner) => turnPoint(corner, center, degrees));
}

/**
 * The upright rectangle around a turned one: the rectangle itself when it is not turned.
 */
export function turnedBounds(rect: TurnRect, degrees: number | undefined): TurnRect {
  if (!turns(degrees)) return rect;
  const corners = turnedCorners(rect, degrees);
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * A board point in the turned rectangle's own frame: where it falls on the rectangle drawn
 * unturned, so a press on a turned block is tested as on an upright one.
 */
export function unturnPoint(
  point: TurnPoint,
  rect: TurnRect,
  degrees: number | undefined,
): TurnPoint {
  if (!turns(degrees)) return point;
  return turnPoint(point, centerOf(rect), -degrees);
}

/**
 * Whether a turned rectangle holds `point`, edges included.
 */
export function turnedContains(
  rect: TurnRect,
  degrees: number | undefined,
  point: TurnPoint,
): boolean {
  const local = unturnPoint(point, rect, degrees);
  return local.x >= rect.x && local.x <= rect.x + rect.w && local.y >= rect.y &&
    local.y <= rect.y + rect.h;
}

/**
 * How far a tiny rounding error may reach without changing an answer.
 */
const EPSILON = 1e-9;

/**
 * Whether a convex polygon and an upright rectangle share any point, edges included: no axis of
 * either separates them.
 */
export function polygonTouches(polygon: readonly TurnPoint[], area: TurnRect): boolean {
  if (polygon.length === 0) return false;
  const xs = polygon.map((point) => point.x);
  const ys = polygon.map((point) => point.y);
  if (Math.max(...xs) < area.x - EPSILON || Math.min(...xs) > area.x + area.w + EPSILON) {
    return false;
  }
  if (Math.max(...ys) < area.y - EPSILON || Math.min(...ys) > area.y + area.h + EPSILON) {
    return false;
  }
  const box = turnedCorners(area, 0);
  for (let at = 0; at < polygon.length; at++) {
    const from = polygon[at];
    const to = polygon[(at + 1) % polygon.length];
    if (from === undefined || to === undefined) continue;
    // The edge's normal is an axis; the two shapes are apart when their shadows on it do not meet.
    const axis = { x: to.y - from.y, y: from.x - to.x };
    if (axis.x === 0 && axis.y === 0) continue;
    const shadow = (points: readonly TurnPoint[]) => {
      const lengths = points.map((point) => point.x * axis.x + point.y * axis.y);
      return { min: Math.min(...lengths), max: Math.max(...lengths) };
    };
    const one = shadow(polygon);
    const other = shadow(box);
    const slack = EPSILON * Math.hypot(axis.x, axis.y);
    if (one.max < other.min - slack || other.max < one.min - slack) return false;
  }
  return true;
}

/**
 * Whether an upright rectangle holds every point of a polygon, edges included.
 */
export function polygonInArea(polygon: readonly TurnPoint[], area: TurnRect): boolean {
  return polygon.every((point) =>
    point.x >= area.x - EPSILON && point.x <= area.x + area.w + EPSILON &&
    point.y >= area.y - EPSILON && point.y <= area.y + area.h + EPSILON
  );
}

/**
 * The area of a polygon, its corners in order either way round.
 */
export function polygonArea(polygon: readonly TurnPoint[]): number {
  let twice = 0;
  for (let at = 0; at < polygon.length; at++) {
    const from = polygon[at];
    const to = polygon[(at + 1) % polygon.length];
    if (from !== undefined && to !== undefined) twice += from.x * to.y - to.x * from.y;
  }
  return Math.abs(twice) / 2;
}

/**
 * The part of a convex polygon inside an upright rectangle (Sutherland and Hodgman's clipping, one
 * side of the rectangle at a time).
 */
export function clipToArea(polygon: readonly TurnPoint[], area: TurnRect): TurnPoint[] {
  // Each side of the area keeps the points on its inner side and cuts the edges that cross it.
  const sides: Array<{
    inside: (point: TurnPoint) => boolean;
    cut: (from: TurnPoint, to: TurnPoint) => TurnPoint;
  }> = [
    { inside: (point) => point.x >= area.x, cut: (from, to) => atX(from, to, area.x) },
    {
      inside: (point) => point.x <= area.x + area.w,
      cut: (from, to) => atX(from, to, area.x + area.w),
    },
    { inside: (point) => point.y >= area.y, cut: (from, to) => atY(from, to, area.y) },
    {
      inside: (point) => point.y <= area.y + area.h,
      cut: (from, to) => atY(from, to, area.y + area.h),
    },
  ];
  let points = [...polygon];
  for (const side of sides) {
    const next: TurnPoint[] = [];
    for (let at = 0; at < points.length; at++) {
      const current = points[at];
      const previous = points[(at + points.length - 1) % points.length];
      if (current === undefined || previous === undefined) continue;
      if (side.inside(current)) {
        if (!side.inside(previous)) next.push(side.cut(previous, current));
        next.push(current);
      } else if (side.inside(previous)) {
        next.push(side.cut(previous, current));
      }
    }
    points = next;
    if (points.length === 0) break;
  }
  return points;
}

/**
 * Where the line from `from` to `to` crosses x.
 */
function atX(from: TurnPoint, to: TurnPoint, x: number): TurnPoint {
  const share = to.x === from.x ? 0 : (x - from.x) / (to.x - from.x);
  return { x, y: from.y + (to.y - from.y) * share };
}

/**
 * Where the line from `from` to `to` crosses y.
 */
function atY(from: TurnPoint, to: TurnPoint, y: number): TurnPoint {
  const share = to.y === from.y ? 0 : (y - from.y) / (to.y - from.y);
  return { x: from.x + (to.x - from.x) * share, y };
}
