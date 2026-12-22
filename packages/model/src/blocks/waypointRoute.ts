/**
 * @module
 * How a connector's waypoints (#102, ADR-0198) change the line it draws, kept apart from the
 * three shapes' own routes. A waypoint is a board point the line passes through, in order between
 * the line's two ends. This module cleans a stored list before a route reads it, and works out the
 * two shapes that need more than the list: the smooth spline a curved line takes through its
 * points (one cubic Bezier a segment, the tangent at a waypoint along the chord between its
 * neighbors so the join is smooth), and the corners an elbowed line takes when it must pass
 * through points (each leg routed at right angles, ends chosen by the router).
 *
 * ```mermaid
 * flowchart LR
 *   LIST["Stored waypoints"] --> CLEAN["cleanWaypoints: finite, no repeats, none on an end"]
 *   CLEAN --> STRAIGHT["Straight: a polyline, sharp corners"]
 *   CLEAN --> SPLINE["Curved: splineControls, a Bezier per segment"]
 *   CLEAN --> ELBOW["Elbowed: elbowThrough, a right angled leg per segment"]
 * ```
 */
import type { CurveControls, PathPoint } from "./connectorPath.ts";
import { CONTROL_SHARE, type CurveWay, MIN_CONTROL } from "./curveRoute.ts";
import { type ElbowEnd, routeAmong, routeElbow } from "./elbowRoute.ts";

/**
 * Two points nearer than this, in board units, are one point.
 */
export const SAME_POINT = 1e-6;

/**
 * Whether two points are one point.
 */
function samePoint(one: PathPoint, other: PathPoint): boolean {
  return Math.abs(one.x - other.x) <= SAME_POINT && Math.abs(one.y - other.y) <= SAME_POINT;
}

/**
 * The waypoints a route reads: each finite point in order, a point repeating the one before it
 * (or the start for the first, the end for the last) left out, since a segment of no length bends
 * nothing. A list with nothing left is the shape's own path.
 */
export function cleanWaypoints(
  start: PathPoint,
  end: PathPoint,
  points: readonly PathPoint[],
): PathPoint[] {
  const kept: PathPoint[] = [];
  let before = start;
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    if (samePoint(point, before)) continue;
    kept.push(point);
    before = point;
  }
  while (kept.length > 0 && samePoint(kept[kept.length - 1] ?? start, end)) kept.pop();
  return kept;
}

/**
 * A step `(dx, dy)` as a unit vector, or null when it has no length.
 */
function unit(dx: number, dy: number): CurveWay | null {
  const length = Math.hypot(dx, dy);
  return length > 0 && Number.isFinite(length) ? { x: dx / length, y: dy / length } : null;
}

/**
 * The control points of the smooth spline from `start` through `via` to `end`, two for each
 * segment (the first leaving the segment's start, the second arriving at its end), or null when a
 * number is not finite. The first control leaves `startWay` and the last arrives against `endWay`
 * at the distance a single curve takes (the larger of MIN_CONTROL and CONTROL_SHARE of the
 * segment); the controls at a waypoint sit CONTROL_SHARE of their segment out along the chord
 * between the waypoint's neighbors, so a curve passes through a waypoint without a corner and
 * without swinging past it.
 */
export function splineControls(
  start: PathPoint,
  startWay: CurveWay | null,
  via: readonly PathPoint[],
  end: PathPoint,
  endWay: CurveWay | null,
): CurveControls | null {
  const anchors = [start, ...via, end];
  const controls: PathPoint[] = [];
  for (let at = 0; at + 1 < anchors.length; at++) {
    const from = anchors[at];
    const to = anchors[at + 1];
    if (from === undefined || to === undefined) return null;
    const chord = unit(to.x - from.x, to.y - from.y);
    if (chord === null) return null;
    const share = Math.hypot(to.x - from.x, to.y - from.y) * CONTROL_SHARE;
    // The end stretches leave and arrive along their sides; the middle ones along the chord
    // between the waypoint's neighbors, so the slope is the same on both sides of it.
    const first = at === 0;
    const final = at + 2 === anchors.length;
    const leaving = first ? (startWay ?? chord) : (tangentAt(anchors, at) ?? chord);
    const way = final ? endWay : tangentAt(anchors, at + 1);
    const arriving = way === null
      ? { x: -chord.x, y: -chord.y }
      : final
      ? way
      : { x: -way.x, y: -way.y };
    const out = first ? Math.max(MIN_CONTROL, share) : share;
    const back = final ? Math.max(MIN_CONTROL, share) : share;
    controls.push(
      { x: from.x + leaving.x * out, y: from.y + leaving.y * out },
      { x: to.x + arriving.x * back, y: to.y + arriving.y * back },
    );
  }
  // Two controls a stretch; any that is not a finite number refuses the whole spline.
  const [one, two, ...rest] = controls;
  if (one === undefined || two === undefined) return null;
  const finite = controls.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  return finite ? [one, two, ...rest] : null;
}

/**
 * The direction a spline runs through the anchor at `at`: along the chord between its neighbors,
 * or null at either end of the list or where the neighbors coincide with it.
 */
function tangentAt(anchors: readonly PathPoint[], at: number): CurveWay | null {
  const before = anchors[at - 1];
  const here = anchors[at];
  const after = anchors[at + 1];
  if (before === undefined || here === undefined || after === undefined) return null;
  return unit(after.x - before.x, after.y - before.y) ?? unit(after.x - here.x, after.y - here.y);
}

/**
 * A route's points with the ones that bend nothing taken out: a point repeating the one before
 * it, or in the middle of a straight run. A point that turns back on itself stays.
 */
export function squashRoute(points: readonly PathPoint[]): PathPoint[] {
  const out: PathPoint[] = [];
  for (const point of points) {
    const previous = out[out.length - 1];
    if (previous !== undefined && samePoint(previous, point)) continue;
    const before = out[out.length - 2];
    if (before !== undefined && previous !== undefined) {
      const crossed = (previous.x - before.x) * (point.y - previous.y) -
        (previous.y - before.y) * (point.x - previous.x);
      const ahead = (previous.x - before.x) * (point.x - previous.x) +
        (previous.y - before.y) * (point.y - previous.y);
      if (Math.abs(crossed) <= SAME_POINT && ahead > 0) out.pop();
    }
    out.push(point);
  }
  return out;
}

/**
 * The route of an elbowed line that passes through `via`: the first leg from the best of `starts`
 * to the first waypoint, a leg between each pair of waypoints, and the last leg to the best of
 * `ends`. Each leg is routed as an elbowed line is, a waypoint a free end that may be left or
 * met any way, so the line keeps right angles. Null when a leg has no route with finite numbers.
 */
export function elbowThrough(
  starts: readonly ElbowEnd[],
  via: readonly PathPoint[],
  ends: readonly ElbowEnd[],
): { readonly start: PathPoint; readonly end: PathPoint; readonly corners: PathPoint[] } | null {
  const spots: ElbowEnd[] = via.map((point) => ({ point, way: null, box: null }));
  const first = spots[0];
  const final = spots[spots.length - 1];
  if (first === undefined || final === undefined) return null;
  const head = routeAmong(starts, [first]);
  const tail = routeAmong([final], ends);
  if (head === null || tail === null) return null;
  const points: PathPoint[] = [...head.route.points];
  for (let at = 0; at + 1 < spots.length; at++) {
    const from = spots[at];
    const to = spots[at + 1];
    if (from === undefined || to === undefined) return null;
    const leg = routeElbow(from, to);
    if (leg === null) return null;
    points.push(...leg.points.slice(1));
  }
  points.push(...tail.route.points.slice(1));
  const route = squashRoute(points);
  return { start: head.start.point, end: tail.end.point, corners: route.slice(1, -1) };
}
