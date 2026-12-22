/**
 * @module
 * The points a connector's line is bent through (#102, #529, ADR-0198), as the reference
 * whiteboard's bend points and a design tool's segment handles: an ordered list of board points
 * between the line's two ends, at most MAX_WAYPOINTS. A straight line runs through them point to
 * point, a curved one as a smooth spline, an elbowed one at right angles. A `waypoints` edit
 * replaces the whole list, so one drag is one edit and one undo step; an empty list straightens the
 * line again. A connector that stores none reads as having none, so a board from before waypoints
 * draws as it did.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["waypoints edit: connector, points"] --> CHECK["At most 64, each a finite board point"]
 *   CHECK -->|"empty"| NONE["The field is removed: the shape's own path"]
 *   CHECK -->|"some"| STORED["Stored whole on the connector"]
 *   STORED -->|"readWaypoints: malformed entries dropped"| VIEW["A connector as read"]
 * ```
 */
import { type InferReadonly, list, number, object } from "@notorious/validation";

/**
 * The most waypoints one connector carries.
 */
export const MAX_WAYPOINTS = 64;

/**
 * How far from the origin a waypoint may lie, as a free end may (`MAX_COORDINATE`).
 */
const WAYPOINT_LIMIT = 1e9;

/**
 * A position on the board a waypoint holds.
 */
const WAYPOINT_COORDINATE = number({
  min: -WAYPOINT_LIMIT,
  max: WAYPOINT_LIMIT,
  description: "A board coordinate",
});

/**
 * One waypoint: a point on the board, in board units.
 */
export const WAYPOINT = object({ x: WAYPOINT_COORDINATE, y: WAYPOINT_COORDINATE });

/**
 * One waypoint as it travels.
 */
export type Waypoint = InferReadonly<typeof WAYPOINT>;

/**
 * A connector's waypoints in order from its `from` end to its `to` end, at most MAX_WAYPOINTS.
 */
export const CONNECTOR_WAYPOINTS = list(WAYPOINT, {
  max: MAX_WAYPOINTS,
  description: "The points the line bends through, from its start to its end, at most 64",
});

/**
 * Whether a value is a coordinate a waypoint may hold: a finite number within the board.
 */
function isCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= WAYPOINT_LIMIT;
}

/**
 * A stored list as a read answers it: each well formed point as a fresh frozen point with minus
 * zero read as zero, a malformed entry dropped, and no more than MAX_WAYPOINTS kept; undefined
 * for none, so a connector that stores none carries no field. Never throws.
 */
export function readWaypoints(value: unknown): Waypoint[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const points: Waypoint[] = [];
  for (const entry of value.slice(0, MAX_WAYPOINTS)) {
    if (typeof entry !== "object" || entry === null) continue;
    const x: unknown = Reflect.get(entry, "x");
    const y: unknown = Reflect.get(entry, "y");
    if (isCoordinate(x) && isCoordinate(y)) points.push(Object.freeze({ x: x + 0, y: y + 0 }));
  }
  return points.length === 0 ? undefined : points;
}

/**
 * Waypoints as stored: plain objects of their two coordinates, minus zero written as zero.
 */
export function storedWaypoints(points: readonly Waypoint[]): { x: number; y: number }[] {
  return points.map((point) => ({ x: point.x + 0, y: point.y + 0 }));
}

/**
 * Whether two connectors' waypoints, either left out for none, are the same.
 */
export function sameWaypoints(
  one: readonly Waypoint[] | undefined,
  other: readonly Waypoint[] | undefined,
): boolean {
  const left = one ?? [];
  const right = other ?? [];
  return left.length === right.length && left.every((point, at) => {
    const match = right[at];
    return match !== undefined && point.x === match.x && point.y === match.y;
  });
}
