/**
 * @module
 * The segment handles of an elbowed connector (#102, ADR-0198 addendum): a handle at the middle
 * of each interior piece of the line, the pieces between its first and its last. Dragging one
 * moves that piece sideways, along its normal (a level piece moves up and down, an upright one
 * left and right), and its two neighbors lengthen or shorten, so every corner stays a right
 * angle. The first and last pieces are not offered: each runs out of an end's side, and moving
 * one would need a jog the person did not ask for.
 *
 * Nothing new is stored. The move is written as waypoints, which an elbowed line already routes
 * through at right angles: the two corners of the moved piece at their new places, and the
 * corners beside it pinned where they are, so the neighbors keep their direction and only their
 * length changes. Pure, so the scene, the input and the tests share one set of rules.
 *
 * ```mermaid
 * flowchart LR
 *   ROUTE["Start, corners, end"] -->|"segmentHandles"| HANDLES["A handle per interior piece"]
 *   HANDLES --> DRAG["Pointer moves along the normal"]
 *   DRAG -->|"movedSegment"| POINTS["Pinned neighbors, two moved corners, kept waypoints"]
 *   POINTS --> PREVIEW["The router draws them at right angles"]
 * ```
 */
import { type ConnectorPath, MAX_WAYPOINTS, type Waypoint } from "@notorious/model/blocks";
import {
  type BendHandle,
  bendHandles,
  type BendPoint,
  lengthNearest,
  runningLengths,
} from "./bendHandles.ts";

/**
 * How near two board coordinates must be to count as level or upright, in board units.
 */
const AXIS_TOLERANCE = 1e-6;

/**
 * The furthest a coordinate may lie from the origin, in board units: the bound a stored waypoint
 * keeps (ADR-0198).
 */
const COORDINATE_LIMIT = 1e9;

/**
 * The axis a piece between two points moves along, which is the one it does not run along: "y"
 * for a level piece, "x" for an upright one, undefined for a slanted piece or one with no length.
 */
export function segmentNormal(
  from: BendPoint,
  to: BendPoint,
): "x" | "y" | undefined {
  if (!Number.isFinite(from.x + from.y + to.x + to.y)) return undefined;
  const level = Math.abs(from.y - to.y) <= AXIS_TOLERANCE;
  const upright = Math.abs(from.x - to.x) <= AXIS_TOLERANCE;
  if (level === upright) return undefined;
  return level ? "y" : "x";
}

/**
 * The segment handles of an elbowed line whose route is `route` (its start, its corners, its
 * end): one at the middle of each interior piece at least `minimum` board units long. The handle's
 * `index` is the piece's place in the route (piece `index` runs from route point `index` to the
 * next) and its `axis` the way it moves. A route of fewer than four points has no interior piece.
 */
export function segmentHandles(
  route: readonly BendPoint[],
  minimum: number,
): BendHandle[] {
  const handles: BendHandle[] = [];
  for (let index = 1; index + 2 < route.length; index++) {
    const from = route[index];
    const to = route[index + 1];
    if (from === undefined || to === undefined) continue;
    const axis = segmentNormal(from, to);
    if (axis === undefined) continue;
    if (!(Math.abs(to.x - from.x) + Math.abs(to.y - from.y) >= minimum)) {
      continue;
    }
    handles.push({
      kind: "segment",
      index,
      axis,
      at: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
    });
  }
  return handles;
}

/**
 * The points an elbowed line runs through at its corners: its start, each corner, its end.
 */
export function elbowRoute(path: ConnectorPath): BendPoint[] {
  return [path.start, ...path.via, path.end];
}

/**
 * The handles of an elbowed connector: one on each waypoint, and a segment handle on each interior
 * piece long enough to hold one. A line with no such piece (a single bend, or a straight run) is
 * offered the stretch handles every shape has, so a person can still pull a waypoint out of it.
 */
export function elbowHandles(
  path: ConnectorPath,
  waypoints: readonly BendPoint[],
  minimum: number,
): BendHandle[] {
  const segments = segmentHandles(elbowRoute(path), minimum);
  if (segments.length === 0) return bendHandles(path, waypoints, minimum);
  const handles: BendHandle[] = waypoints.map((at, index) => ({
    kind: "waypoint",
    index,
    at,
  }));
  return [...handles, ...segments];
}

/**
 * Whether two points are one point.
 */
function samePlace(one: BendPoint, other: BendPoint): boolean {
  return Math.abs(one.x - other.x) <= AXIS_TOLERANCE &&
    Math.abs(one.y - other.y) <= AXIS_TOLERANCE;
}

/**
 * A point of `route` as a waypoint, with negative zero made plain zero so the stored list is
 * stable.
 */
function waypointAt(point: BendPoint): Waypoint {
  return { x: point.x + 0, y: point.y + 0 };
}

/**
 * The waypoints that move piece `index` of an elbowed route sideways by `offset` board units, or
 * null when the move cannot be written: a piece that is not interior, level or upright, an offset
 * that is not a finite number, a corner pushed past the board's bound, or a list that would pass
 * MAX_WAYPOINTS. An offset of zero returns the list as it is.
 *
 * The list keeps the waypoints at or before the corner ahead of the piece and at or after the
 * corner behind it, pins those two corners (they stay where they are, so the pieces beside the
 * moved one keep their direction), and puts the moved piece's own two corners at their new places.
 * A waypoint on the moved piece or on its neighbors would fight the move, so it is dropped: the
 * moved corners take its place.
 */
export function movedSegment(
  waypoints: readonly Waypoint[],
  route: readonly BendPoint[],
  index: number,
  offset: number,
): Waypoint[] | null {
  const from = route[index];
  const to = route[index + 1];
  if (!Number.isInteger(index) || index < 1 || index + 2 >= route.length) {
    return null;
  }
  if (from === undefined || to === undefined || !Number.isFinite(offset)) {
    return null;
  }
  const axis = segmentNormal(from, to);
  if (axis === undefined) return null;
  if (offset === 0) return waypoints.map(waypointAt);
  const lengths = runningLengths(route);
  const ahead = lengths[index - 1] ?? 0;
  const behind = lengths[index + 2] ?? Infinity;
  const before: Waypoint[] = [];
  const after: Waypoint[] = [];
  let along = 0;
  for (const waypoint of waypoints) {
    along = lengthNearest(route, lengths, waypoint, along);
    if (along <= ahead + AXIS_TOLERANCE) before.push(waypointAt(waypoint));
    else if (along >= behind - AXIS_TOLERANCE) after.push(waypointAt(waypoint));
  }
  const near = route[index - 1];
  const far = route[index + 2];
  // The ends of the line are never pinned: they are the line's own, not corners to hold.
  if (near !== undefined && index - 1 > 0 && !sameLast(before, near)) {
    before.push(waypointAt(near));
  }
  if (
    far !== undefined && index + 2 < route.length - 1 && !sameFirst(after, far)
  ) {
    after.unshift(waypointAt(far));
  }
  const shifted = (point: BendPoint): Waypoint =>
    waypointAt(
      axis === "x" ? { x: point.x + offset, y: point.y } : { x: point.x, y: point.y + offset },
    );
  const points = [...before, shifted(from), shifted(to), ...after];
  const bounded = points.every((point) =>
    Math.abs(point.x) <= COORDINATE_LIMIT &&
    Math.abs(point.y) <= COORDINATE_LIMIT
  );
  return bounded && points.length <= MAX_WAYPOINTS ? points : null;
}

/**
 * Whether the last of `list` is at `point`.
 */
function sameLast(list: readonly Waypoint[], point: BendPoint): boolean {
  const last = list[list.length - 1];
  return last !== undefined && samePlace(last, point);
}

/**
 * Whether the first of `list` is at `point`.
 */
function sameFirst(list: readonly Waypoint[], point: BendPoint): boolean {
  const first = list[0];
  return first !== undefined && samePlace(first, point);
}
