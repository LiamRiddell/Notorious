/**
 * @module
 * What a press, a hover and a marquee take of the connectors (#44): a connector is hit within
 * the larger of 6 screen pixels and half its width and 4 pixels of its line, and anywhere on its
 * arrowhead; a marquee takes a connector whose whole path lies inside it, and a lasso one whose
 * whole path its loop holds (#169). Pure, so the scene
 * asks with the paths it last drew and tests ask with paths of their own.
 *
 * ```mermaid
 * flowchart LR
 *   POINT["A board point, the zoom"] --> NEAR["Distance to each line, 0 on its arrowhead"]
 *   NEAR -->|"within the tolerance"| HIT["The nearest connector"]
 *   AREA["A marquee"] --> INSIDE["Every point of the path inside"] --> TAKEN["Connectors taken"]
 * ```
 */
import { segmentDistance } from "@notorious/common";
import type { ConnectorPath, LassoLoop, PathPoint } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";

/**
 * The least distance a press is taken by a line from, in screen pixels.
 */
export const LINE_HIT_PIXELS = 6;

/**
 * How far past half a thick line's width a press still takes it, in screen pixels.
 */
const THICK_LINE_REACH = 4;

/**
 * How far from a line `width` board units wide a press at `zoom` takes it, in board units: 6
 * pixels, or half the width and 4 pixels when that is wider. A zoom that is no number above zero
 * reaches nothing.
 */
export function hitTolerance(width: number, zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 0;
  const drawn = Number.isFinite(width) && width > 0 ? width * zoom : 0;
  return Math.max(LINE_HIT_PIXELS, drawn / 2 + THICK_LINE_REACH) / zoom;
}

/**
 * Whether a point is inside a closed outline, edges included: on an edge, or crossing it an odd
 * number of times going right.
 */
export function insideOutline(point: PathPoint, outline: readonly PathPoint[]): boolean {
  let inside = false;
  for (let index = 0; index < outline.length; index++) {
    const one = outline[index];
    const other = outline[(index + 1) % outline.length];
    if (one === undefined || other === undefined) continue;
    if (segmentDistance(point.x, point.y, one.x, one.y, other.x, other.y) <= 1e-9) return true;
    const crosses = (one.y > point.y) !== (other.y > point.y) &&
      point.x < one.x + ((point.y - one.y) / (other.y - one.y)) * (other.x - one.x);
    if (crosses) inside = !inside;
  }
  return inside;
}

/**
 * How far a point is from an open run of segments.
 */
function runDistance(point: PathPoint, run: readonly PathPoint[]): number {
  let nearest = Infinity;
  for (let index = 1; index < run.length; index++) {
    const one = run[index - 1];
    const other = run[index];
    if (one !== undefined && other !== undefined) {
      nearest = Math.min(
        nearest,
        segmentDistance(point.x, point.y, one.x, one.y, other.x, other.y),
      );
    }
  }
  return nearest;
}

/**
 * How far a point is from a connector as drawn: 0 inside one of its caps, otherwise from its line
 * or the nearest run a cap strokes.
 */
export function pathDistance(path: ConnectorPath, point: PathPoint): number {
  // A straight line is one segment; an elbowed one runs through its corners (#57).
  let nearest = path.line.length === 2
    ? segmentDistance(point.x, point.y, path.start.x, path.start.y, path.end.x, path.end.y)
    : runDistance(point, [path.start, ...path.line.slice(1, -1), path.end]);
  for (const cap of path.caps) {
    for (const outline of [...cap.solid, ...cap.hollow]) {
      if (insideOutline(point, outline)) return 0;
    }
    for (const run of cap.strokes) nearest = Math.min(nearest, runDistance(point, run));
  }
  return nearest;
}

/**
 * The connector of `paths` nearest `point` within reach, or undefined: `reach` board units, or each
 * path's own (a wide line reaches further), the nearest counted as a share of its reach. A point
 * that is not finite takes none, and a path whose reach is no number above zero is passed by.
 */
export function connectorNear(
  paths: Iterable<readonly [string, ConnectorPath]>,
  point: PathPoint,
  reach: number | ((path: ConnectorPath) => number),
): string | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
  let found: string | undefined;
  // The nearest so far, as a share of its own reach, so a wide line's wider reach counts as much.
  let nearest = 1;
  for (const [id, path] of paths) {
    const tolerance = typeof reach === "number" ? reach : reach(path);
    if (!Number.isFinite(tolerance) || tolerance <= 0) continue;
    const box = path.bounds;
    // Most connectors are far away: their bounds rule them out without any arithmetic on lines.
    if (
      point.x < box.x - tolerance || point.x > box.x + box.w + tolerance ||
      point.y < box.y - tolerance || point.y > box.y + box.h + tolerance
    ) continue;
    const share = pathDistance(path, point) / tolerance;
    if (share <= nearest) {
      nearest = share;
      found = id;
    }
  }
  return found;
}

/**
 * Anything that lists ids by the rectangles that meet an area, in one steady order (the scene's
 * grid of connector bounds).
 */
export interface BoundsIndex {
  inOrder(area: Rect): string[];
}

/**
 * `connectorNear` over the paths the index lists near `point` instead of all of them (#1106): a
 * path further from the point than `widestReach`, the largest reach any path has, cannot be hit,
 * so only the paths whose bounds meet that square are asked. The answer is the same as the walk
 * over every path, except that a tie between two lines at exactly the same distance goes to the
 * one drawn last (the index lists in drawing order). A reach that is no finite number is walked
 * over every path.
 */
export function connectorNearIndexed(
  paths: ReadonlyMap<string, ConnectorPath>,
  index: BoundsIndex,
  point: PathPoint,
  reach: (path: ConnectorPath) => number,
  widestReach: number,
): string | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
  if (!Number.isFinite(widestReach)) return connectorNear(paths, point, reach);
  // A little more than the reach, so rounding at the edge of a cell never drops a path.
  const span = Math.max(widestReach, 0) + 1;
  const near = index.inOrder({ x: point.x - span, y: point.y - span, w: 2 * span, h: 2 * span });
  const listed: [string, ConnectorPath][] = [];
  for (const id of near) {
    const path = paths.get(id);
    if (path !== undefined) listed.push([id, path]);
  }
  return connectorNear(listed, point, reach);
}

/**
 * Whether every point of a connector, its caps included, lies inside `area`.
 */
export function pathInside(path: ConnectorPath, area: Rect): boolean {
  const inside = (point: PathPoint) =>
    point.x >= area.x && point.x <= area.x + area.w && point.y >= area.y &&
    point.y <= area.y + area.h;
  return inside(path.start) && inside(path.end) && path.line.every(inside) &&
    path.caps.every((cap) =>
      [...cap.solid, ...cap.hollow, ...cap.strokes].every((points) => points.every(inside))
    );
}

/**
 * Whether a lasso's loop holds the whole of a connector's path (#169): the line from end to end
 * and each cap, every point inside and no stretch crossing the loop.
 */
export function pathInLoop(path: ConnectorPath, loop: LassoLoop): boolean {
  if (!loop.holdsLine([path.start, ...path.line, path.end])) return false;
  return path.caps.every((cap) =>
    [...cap.solid, ...cap.hollow, ...cap.strokes].every((points) =>
      points.length === 0 || loop.holdsLine(points)
    )
  );
}

/**
 * Whether both ends of a connector's path lie inside `area`, edges included: what a long press's
 * precise marquee asks of a line (#162).
 */
export function endsInside(path: ConnectorPath, area: Rect): boolean {
  const inside = (point: PathPoint) =>
    point.x >= area.x && point.x <= area.x + area.w && point.y >= area.y &&
    point.y <= area.y + area.h;
  return inside(path.start) && inside(path.end);
}
