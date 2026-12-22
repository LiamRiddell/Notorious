/**
 * @module
 * How a curved connector bends (#85, ADR-0197): one cubic Bezier from the point its `from` end
 * attaches to the point its `to` end attaches. Each end leaves straight out of its side, so the
 * curve starts and finishes perpendicular to the block's edge and an arrowhead sits along the
 * curve's own direction. The two control points sit out from the ends along those ways, each
 * CONTROL_SHARE of the distance between the ends away and never nearer than MIN_CONTROL, so a
 * short line still leaves its block cleanly and a long one swings wide. An end with no side (a free
 * end) leaves toward the other end, which draws that half straight.
 *
 * The canvas draws, hits, culls and labels a line from its flattened polyline, so the curve is
 * cut into straight pieces here, enough of them that the pieces stay within FLATNESS board units
 * of the true curve at any zoom the canvas draws a line at.
 *
 * ```mermaid
 * flowchart LR
 *   ENDS["Ends and the way out of each side"] --> CONTROLS["Control points: 40% of the distance, at least 24"]
 *   CONTROLS --> CURVE["Cubic Bezier"]
 *   CURVE --> CUT["Cut into pieces by how sharply it bends"]
 *   CUT --> LINE["The path's line: drawn, hit and walked by labels"]
 * ```
 */
import type { PathPoint } from "./connectorPath.ts";

/**
 * The share of the distance between a curve's ends that each control point sits out from its end.
 */
export const CONTROL_SHARE = 0.4;

/**
 * The nearest a control point sits to its end, in board units.
 */
export const MIN_CONTROL = 24;

/**
 * How far the straight pieces may stray from the true curve, in board units.
 */
export const FLATNESS = 0.3;

/**
 * The fewest pieces a curve is cut into.
 */
export const MIN_PIECES = 6;

/**
 * The most pieces a curve is cut into.
 */
export const MAX_PIECES = 64;

/**
 * A direction as a unit vector in board units, or null for none.
 */
export interface CurveWay {
  readonly x: number;
  readonly y: number;
}

/**
 * The control points of the curve from `start` to `end`, leaving `startWay` and arriving against
 * `endWay` (the way out of the end's own side), or null when a number is not finite. A null way
 * points the control toward the other end.
 */
export function curveControls(
  start: PathPoint,
  startWay: CurveWay | null,
  end: PathPoint,
  endWay: CurveWay | null,
): readonly [PathPoint, PathPoint] | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const squared = dx * dx + dy * dy;
  const distance = squared < Number.MAX_VALUE ? Math.sqrt(squared) : Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || !(distance > 0)) return null;
  const reach = Math.max(MIN_CONTROL, distance * CONTROL_SHARE);
  // Toward the other end for a free end, which is a unit step along the chord.
  const along = { x: dx / distance, y: dy / distance };
  const out = startWay ?? along;
  const back = endWay ?? { x: -along.x, y: -along.y };
  const first = { x: start.x + out.x * reach, y: start.y + out.y * reach };
  const second = { x: end.x + back.x * reach, y: end.y + back.y * reach };
  const finite = [first.x, first.y, second.x, second.y].every(Number.isFinite);
  return finite ? [first, second] : null;
}

/**
 * The point of the cubic Bezier at `share` (0 to 1) along its parameter.
 */
export function curvePoint(
  start: PathPoint,
  controls: readonly [PathPoint, PathPoint],
  end: PathPoint,
  share: number,
): PathPoint {
  const rest = 1 - share;
  const weightStart = rest * rest * rest;
  const weightFirst = 3 * rest * rest * share;
  const weightSecond = 3 * rest * share * share;
  const weightEnd = share * share * share;
  return {
    x: weightStart * start.x + weightFirst * controls[0].x + weightSecond * controls[1].x +
      weightEnd * end.x,
    y: weightStart * start.y + weightFirst * controls[0].y + weightSecond * controls[1].y +
      weightEnd * end.y,
  };
}

/**
 * How many straight pieces keep a curve within FLATNESS: from the control polygon's second
 * differences, which bound the curve's acceleration, held between MIN_PIECES and MAX_PIECES.
 */
export function piecesFor(
  start: PathPoint,
  controls: readonly [PathPoint, PathPoint],
  end: PathPoint,
): number {
  const [one, two] = controls;
  const firstX = start.x - 2 * one.x + two.x;
  const firstY = start.y - 2 * one.y + two.y;
  const lastX = one.x - 2 * two.x + end.x;
  const lastY = one.y - 2 * two.y + end.y;
  // The larger square, rooted once; a square that overflows makes the root infinite, which asks
  // for the most pieces.
  const bend = Math.sqrt(
    Math.max(firstX * firstX + firstY * firstY, lastX * lastX + lastY * lastY),
  );
  // The error of cutting a curve into n pieces is at most 6 * bend / (8 * n * n).
  const needed = Math.ceil(Math.sqrt((0.75 * bend) / FLATNESS));
  if (!Number.isFinite(needed)) return MAX_PIECES;
  return Math.min(MAX_PIECES, Math.max(MIN_PIECES, needed));
}

/**
 * The curve cut into straight pieces, its first point `start` and its last `end` exactly.
 */
export function flattenCurve(
  start: PathPoint,
  controls: readonly [PathPoint, PathPoint],
  end: PathPoint,
): PathPoint[] {
  const pieces = piecesFor(start, controls, end);
  const points: PathPoint[] = [start];
  for (let step = 1; step < pieces; step++) {
    points.push(curvePoint(start, controls, end, step / pieces));
  }
  points.push(end);
  return points;
}
