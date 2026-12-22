/**
 * @module
 * The bend handles of a selected connector (#102, #529, ADR-0198): a round handle on each
 * waypoint, and a smaller one at the middle of each stretch of line between two neighbors (the
 * line's start, its waypoints and its end). Pressing a waypoint's handle and dragging moves it;
 * pressing a stretch's handle and dragging adds a waypoint there and moves it. Dropping a waypoint
 * on the line's start or end, or on the waypoint beside it, merges it away. While a waypoint is
 * dragged it snaps to the horizontal or vertical line through each neighbor, so a segment is easy
 * to make level or upright, which an elbowed line needs. Pure, so the scene, the input and the
 * tests share one set of rules.
 *
 * ```mermaid
 * flowchart LR
 *   PATH["Path and waypoints"] -->|"bendHandles"| HANDLES["A handle per waypoint and per stretch"]
 *   PRESS["Press at a point"] -->|"bendHandleAt"| HANDLE["The nearest handle in reach"]
 *   HANDLE --> DRAG["Pointer moves: bentWaypoints"]
 *   DRAG --> DROP["Release: merged, or set whole in one edit"]
 * ```
 */
import { type ConnectorPath, MAX_WAYPOINTS, type Waypoint } from "@notorious/model/blocks";
import { pointAlong } from "./connectorLabels.ts";

/**
 * The radius of a waypoint's handle, in screen pixels: the size of an end handle.
 */
export const WAYPOINT_HANDLE_RADIUS = 5;

/**
 * The radius of the handle at the middle of a stretch of line, in screen pixels.
 */
export const STRETCH_HANDLE_RADIUS = 3.5;

/**
 * How near a handle a press takes it, in screen pixels.
 */
export const BEND_HANDLE_REACH = 6;

/**
 * How near a neighbor a dragged waypoint must be dropped to merge into it, in screen pixels.
 */
export const MERGE_REACH = 8;

/**
 * How near a neighbor's level or upright line a dragged waypoint snaps to it, in screen pixels.
 */
export const SNAP_REACH = 6;

/**
 * The least length, in screen pixels, a stretch needs for its handle to be drawn: shorter, it
 * would sit on the handles at its ends.
 */
export const STRETCH_MIN_PIXELS = 24;

/**
 * A point on the board.
 */
export interface BendPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * One bend handle: on the waypoint `index`, or at the middle of the stretch `index`, which lies
 * between the line's anchors `index` and `index + 1` (anchor 0 is the start, the last the end), so
 * a waypoint added there takes place `index` in the list. On an elbowed line a segment handle
 * (segmentHandles.ts) is at the middle of the inner piece `index` of the line's route instead, and
 * moves that piece along `axis`.
 */
export interface BendHandle {
  readonly kind: "waypoint" | "stretch" | "segment";
  readonly index: number;
  readonly at: BendPoint;
  /**
   * For a segment handle, the axis the piece moves along (ADR-0198 addendum); left out otherwise.
   */
  readonly axis?: "x" | "y";
}

/**
 * The distance along a run of points at which the point nearest `at` lies, looking only from
 * `from` onward so the waypoints keep their order along the line.
 */
export function lengthNearest(
  line: readonly BendPoint[],
  lengths: readonly number[],
  at: BendPoint,
  from: number,
): number {
  let best = from;
  let bestDistance = Infinity;
  for (let piece = 1; piece < line.length; piece++) {
    const start = line[piece - 1];
    const end = line[piece];
    const before = lengths[piece - 1];
    const after = lengths[piece];
    if (start === undefined || end === undefined || before === undefined) continue;
    if (after === undefined || after < from) continue;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const span = dx * dx + dy * dy;
    const share = span > 0
      ? Math.min(1, Math.max(0, ((at.x - start.x) * dx + (at.y - start.y) * dy) / span))
      : 0;
    const distance = Math.hypot(start.x + dx * share - at.x, start.y + dy * share - at.y);
    const along = Math.max(from, before + (after - before) * share);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = along;
    }
  }
  return best;
}

/**
 * The running length of a run of points: 0 at its first, its whole length at its last.
 */
export function runningLengths(line: readonly BendPoint[]): number[] {
  const lengths = [0];
  for (let at = 1; at < line.length; at++) {
    const from = line[at - 1];
    const to = line[at];
    const step = from === undefined || to === undefined
      ? 0
      : Math.hypot(to.x - from.x, to.y - from.y);
    lengths.push((lengths[at - 1] ?? 0) + (Number.isFinite(step) ? step : 0));
  }
  return lengths;
}

/**
 * The handles of a connector: one on each waypoint, and one at the middle (by length) of each
 * stretch between two neighbors that is at least `minimum` board units long. A line at the most
 * waypoints has no stretch handles, since a drag from one could add none. A path with no line has
 * none.
 */
export function bendHandles(
  path: ConnectorPath,
  waypoints: readonly BendPoint[],
  minimum: number,
): BendHandle[] {
  const line = path.line;
  const lengths = runningLengths(line);
  const total = lengths[lengths.length - 1] ?? 0;
  if (!(total > 0)) return [];
  const handles: BendHandle[] = [];
  // Each anchor's distance along the line: the start at 0, the end at the total.
  const along: number[] = [0];
  let from = 0;
  for (const waypoint of waypoints) {
    from = lengthNearest(line, lengths, waypoint, from);
    along.push(from);
  }
  along.push(total);
  waypoints.forEach((at, index) => handles.push({ kind: "waypoint", index, at }));
  if (waypoints.length >= MAX_WAYPOINTS) return handles;
  for (let index = 0; index + 1 < along.length; index++) {
    const before = along[index] ?? 0;
    const after = along[index + 1] ?? total;
    if (after - before < minimum) continue;
    const middle = pointAlong(line, (before + after) / 2 / total);
    if (middle !== null) handles.push({ kind: "stretch", index, at: { x: middle.x, y: middle.y } });
  }
  return handles;
}

/**
 * The handle nearest a board point within `reach` board units, a waypoint's before a stretch's
 * where both are in reach; undefined for none.
 */
export function bendHandleAt(
  handles: readonly BendHandle[],
  point: BendPoint,
  reach: number,
): BendHandle | undefined {
  let found: BendHandle | undefined;
  let nearest = Infinity;
  for (const handle of handles) {
    const distance = Math.hypot(handle.at.x - point.x, handle.at.y - point.y);
    if (!(distance <= reach)) continue;
    // A waypoint wins over a stretch's handle beside it.
    const beats = found === undefined ||
      (handle.kind === "waypoint" && found.kind === "stretch") ||
      (handle.kind === found.kind && distance < nearest);
    if (beats) {
      found = handle;
      nearest = distance;
    }
  }
  return found;
}

/**
 * The anchors of a line: its start, its waypoints, its end.
 */
function anchorsOf(start: BendPoint, waypoints: readonly BendPoint[], end: BendPoint): BendPoint[] {
  return [start, ...waypoints, end];
}

/**
 * A point moved onto the level or upright line through a neighbor when it is within `reach` of it,
 * each axis on its own.
 */
export function snapToNeighbors(
  at: BendPoint,
  neighbors: readonly BendPoint[],
  reach: number,
): BendPoint {
  let x = at.x;
  let y = at.y;
  let nearestX = reach;
  let nearestY = reach;
  for (const neighbor of neighbors) {
    if (Math.abs(neighbor.x - at.x) <= nearestX) {
      nearestX = Math.abs(neighbor.x - at.x);
      x = neighbor.x;
    }
    if (Math.abs(neighbor.y - at.y) <= nearestY) {
      nearestY = Math.abs(neighbor.y - at.y);
      y = neighbor.y;
    }
  }
  return { x, y };
}

/**
 * What a drag of a bend handle to `at` makes of a connector's waypoints, for the preview and the
 * edit alike. A waypoint's handle moves that waypoint; a stretch's handle adds one at its place in
 * the list. The point snaps to the level and upright lines through its two neighbors within
 * `snap`, and is merged away when it lies within `merge` of either neighbor (the line's start or
 * end among them) or when adding it would pass MAX_WAYPOINTS. `merged` says so, so a release on a
 * neighbor removes the waypoint rather than leaving it under another.
 */
export function bentWaypoints(
  waypoints: readonly Waypoint[],
  handle: Pick<BendHandle, "kind" | "index">,
  at: BendPoint,
  ends: { readonly start: BendPoint; readonly end: BendPoint },
  reaches: { readonly snap: number; readonly merge: number },
): { readonly points: Waypoint[]; readonly merged: boolean } {
  const adding = handle.kind === "stretch";
  const list = waypoints.map((point) => ({ x: point.x, y: point.y }));
  const without = adding ? list : list.filter((_, index) => index !== handle.index);
  if (adding && list.length >= MAX_WAYPOINTS) return { points: list, merged: true };
  const anchors = anchorsOf(ends.start, without, ends.end);
  const before = anchors[handle.index];
  const after = anchors[handle.index + 1];
  const neighbors = [before, after].flatMap((anchor) => anchor === undefined ? [] : [anchor]);
  const moved = snapToNeighbors(at, neighbors, reaches.snap);
  const merged = neighbors.some((anchor) =>
    Math.hypot(anchor.x - at.x, anchor.y - at.y) <= reaches.merge
  );
  if (merged || !Number.isFinite(moved.x) || !Number.isFinite(moved.y)) {
    return { points: without, merged: true };
  }
  const points = without.slice();
  points.splice(handle.index, 0, { x: moved.x + 0, y: moved.y + 0 });
  return { points, merged: false };
}

/**
 * The waypoints with the one at `index` taken away; the same list for an index that names none.
 */
export function withoutWaypoint(waypoints: readonly Waypoint[], index: number): Waypoint[] {
  return waypoints.filter((_, at) => at !== index).map((point) => ({ x: point.x, y: point.y }));
}
