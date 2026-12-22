/**
 * @module
 * The rules of dragging a connector's bend handle (#102, ADR-0198), apart from the input that
 * feeds them: what a press on a handle grabs, when a drag has begun, what the waypoints are with
 * the pointer where it is, and when two presses on one waypoint make a double press that removes
 * it. The input holds the gesture; this file holds what it computes, so each rule is tested
 * alone.
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["Press on a handle"] --> GRAB["startBend: the target and the press point"]
 *   GRAB -->|"moves"| DRAG["dragBend: past the threshold, bentWaypoints"]
 *   DRAG --> PREVIEW["Preview: the line through the new points"]
 *   GRAB -->|"two quick presses on one waypoint"| REMOVE["doublePress: the waypoint goes"]
 *   PREVIEW -->|"release"| EDIT["One waypoints edit"]
 * ```
 */
import type { Waypoint } from "@notorious/model/blocks";
import {
  BEND_HANDLE_REACH,
  type BendHandle,
  type BendPoint,
  bentWaypoints,
  MERGE_REACH,
  SNAP_REACH,
} from "./bendHandles.ts";
import { type BendSnapper, bendSnapThreshold } from "./bendSnap.ts";
import { movedSegment } from "./segmentHandles.ts";

/**
 * How soon, in milliseconds, a second press on a waypoint's handle makes a double press.
 */
export const DOUBLE_PRESS_MS = 400;

/**
 * A bend handle under a press: the connector, the handle, the waypoints it has now and where its
 * line starts and ends.
 */
export interface BendTarget {
  readonly connector: string;
  readonly handle: BendHandle;
  readonly waypoints: readonly Waypoint[];
  readonly start: BendPoint;
  readonly end: BendPoint;
  /**
   * For an elbowed line, its start, its corners and its end, which a segment handle moves a piece
   * of (ADR-0198 addendum); left out for the other shapes.
   */
  readonly route?: readonly BendPoint[];
}

/**
 * A bend being dragged, as the scene draws it ahead of the board: the connector and the waypoints
 * its line runs through now.
 */
export interface BendPreview {
  readonly connector: string;
  readonly points: readonly Waypoint[];
}

/**
 * A bend handle being dragged. Until the press travels the drag threshold it is a click, which
 * changes nothing.
 */
export interface BendGesture {
  readonly kind: "bend";
  readonly target: BendTarget;
  readonly start: BendPoint;
  moved: boolean;
  points: Waypoint[] | null;
  /**
   * Snapping to the line's own points and the blocks near the pointer, with Align objects on;
   * null otherwise (ADR-0198 addendum).
   */
  readonly snapper: BendSnapper | null;
}

/**
 * The last press on a waypoint's handle that did not travel, for a double press.
 */
export interface LastPress {
  readonly connector: string;
  readonly index: number;
  readonly time: number;
}

/**
 * The reach of a press on a handle in board units at `zoom`, `scale` times the base reach for a
 * finger.
 */
export function bendReach(zoom: number, scale = 1): number {
  return Number.isFinite(zoom) && zoom > 0 ? BEND_HANDLE_REACH * scale / zoom : 0;
}

/**
 * The line's own points a drag of `target`'s handle may snap to: its ends and its waypoints other
 * than the one dragged, or for a segment handle the route's points other than the piece's two
 * corners.
 */
export function bendOwnPoints(target: BendTarget): BendPoint[] {
  const { handle } = target;
  if (handle.kind === "segment" && target.route !== undefined) {
    return target.route.filter((_, at) => at !== handle.index && at !== handle.index + 1);
  }
  const others = target.waypoints.filter((_, at) =>
    handle.kind !== "waypoint" || at !== handle.index
  );
  return [target.start, target.end, ...others];
}

/**
 * A gesture grabbing `target`, pressed at screen point `start`.
 */
export function startBend(
  target: BendTarget,
  start: BendPoint,
  snapper: BendSnapper | null = null,
): BendGesture {
  return { kind: "bend", target, start, moved: false, points: null, snapper };
}

/**
 * Moves a bend gesture to screen point `screen`, the board point `at` at `zoom`: false while the
 * press has not traveled `threshold` pixels, true once it is a drag, with `points` the waypoints
 * the line runs through now.
 */
export function dragBend(
  gesture: BendGesture,
  screen: BendPoint,
  at: BendPoint,
  zoom: number,
  threshold: number,
): boolean {
  const traveled = Math.abs(screen.x - gesture.start.x) + Math.abs(screen.y - gesture.start.y);
  if (!gesture.moved && traveled < threshold) return false;
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y) || !(zoom > 0)) return gesture.moved;
  gesture.moved = true;
  const { target } = gesture;
  if (target.handle.kind === "segment") {
    gesture.points = segmentDrag(gesture, screen, zoom) ?? gesture.points;
    return true;
  }
  const { snapper } = gesture;
  // With a snapper the point lands on the nearest own point or block line, which includes the
  // neighbors, so the neighbor snap of bentWaypoints is left to it.
  const caught = snapper === null ? at : snapper.snapPoint(at, bendSnapThreshold(zoom));
  gesture.points = bentWaypoints(target.waypoints, target.handle, caught, target, {
    snap: snapper === null ? SNAP_REACH / zoom : 0,
    merge: MERGE_REACH / zoom,
  }).points;
  return true;
}

/**
 * The waypoints a segment handle's drag makes: the piece moved along its normal by how far the
 * pointer has traveled that way since the press; null when the move cannot be written.
 */
function segmentDrag(gesture: BendGesture, screen: BendPoint, zoom: number): Waypoint[] | null {
  const { target } = gesture;
  const { handle } = target;
  if (target.route === undefined) return null;
  const axis = handle.axis === "x" ? "x" : "y";
  let offset = (axis === "x" ? screen.x - gesture.start.x : screen.y - gesture.start.y) / zoom;
  const from = target.route[handle.index];
  const to = target.route[handle.index + 1];
  if (gesture.snapper !== null && from !== undefined && to !== undefined) {
    // The piece's position is snapped, and the guide runs along its extent.
    const base = from[axis];
    const across = axis === "x" ? "y" : "x";
    const caught = gesture.snapper.snapAxis(
      axis,
      base + offset,
      from[across],
      to[across],
      bendSnapThreshold(zoom),
    );
    offset = caught - base;
  }
  return movedSegment(target.waypoints, target.route, handle.index, offset);
}

/**
 * Whether a press on `target` at `time` is the second of a double press: the same waypoint of the
 * same connector pressed again within DOUBLE_PRESS_MS of `last`.
 */
export function isDoublePress(
  last: LastPress | null,
  target: BendTarget,
  time: number,
): boolean {
  return last !== null && target.handle.kind === "waypoint" &&
    last.connector === target.connector && last.index === target.handle.index &&
    time >= last.time && time - last.time <= DOUBLE_PRESS_MS;
}
