/**
 * @module
 * The points of a pen or highlighter stroke (#167, ADR-0106): what the pen's samples become before
 * they are stored. A stroke keeps its raw points, not the outline drawn from them, so it can be
 * drawn again at any size and exported as a path. Each point is its place in board units from the
 * stroke block's top left corner and the pen's pressure there, from 0 to 1 (0.5 where the device
 * reports none). On commit the samples are freed of anything not finite, simplified with
 * Ramer-Douglas-Peucker to half a screen pixel at the zoom they were drawn at, and kept to
 * `MAX_STROKE_POINTS`; a stroke Shift held is one straight segment in 45 degree steps.
 */

import { segmentDistance } from "@notorious/common";
import { MAX_STROKE_POINTS } from "@notorious/protocol";

export { MAX_STROKE_POINTS };

/**
 * How far from its neighbors' line a sample may be and still be dropped, in screen pixels at the
 * zoom the stroke was drawn at.
 */
export const SIMPLIFY_PIXELS = 0.5;

/**
 * The pressure kept for a point whose device reports none.
 */
export const DEFAULT_PRESSURE = 0.5;

/**
 * Board units are kept to two decimal places, pressure to two as well.
 */
const PLACES = 100;

/**
 * One sampled point of a stroke: where, in board units, and the pen's pressure there.
 */
export interface StrokePoint {
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

/**
 * A rectangle in board units.
 */
export interface StrokeBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * What a stroke's samples became: the points kept, and whether they were cut down further than the
 * simplifying tolerance to fit `MAX_STROKE_POINTS`, which the app says.
 */
export interface SimplifiedStroke {
  readonly points: readonly StrokePoint[];
  readonly reduced: boolean;
}

/**
 * A value kept to two decimal places, with no negative zero.
 */
function rounded(value: number): number {
  const kept = Math.round(value * PLACES) / PLACES;
  return kept === 0 ? 0 : kept;
}

/**
 * A pressure kept in 0 to 1, the default for one that is not a finite number. A device that
 * reports 0 for a pen in contact (some mice report 0 while a button is down) reads as the default.
 */
export function strokePressure(pressure: number): number {
  if (!Number.isFinite(pressure) || pressure <= 0) return DEFAULT_PRESSURE;
  return Math.min(1, pressure);
}

/**
 * The samples with every point that is not finite left out, and a sample at the same place as the
 * one before it dropped.
 */
export function finiteSamples(samples: readonly StrokePoint[]): StrokePoint[] {
  const kept: StrokePoint[] = [];
  for (const sample of samples) {
    if (!Number.isFinite(sample.x) || !Number.isFinite(sample.y)) continue;
    const last = kept.at(-1);
    if (last !== undefined && last.x === sample.x && last.y === sample.y) continue;
    kept.push({ x: sample.x, y: sample.y, pressure: strokePressure(sample.pressure) });
  }
  return kept;
}

/**
 * The longest run of samples simplified as one: a longer stroke is simplified a run at a time,
 * each run's ends kept, so a hostile scribble costs at most this many steps a sample.
 */
const RUN = 1024;

/**
 * The points Ramer-Douglas-Peucker keeps within `tolerance` board units, the first and last
 * always, a run of `RUN` samples at a time. Worked with a stack rather than recursion, so 100,000
 * samples never run out of stack, and a tie for the farthest point splits nearest the middle, so a
 * zigzag splits evenly.
 */
export function simplifyPoints(
  points: readonly StrokePoint[],
  tolerance: number,
): StrokePoint[] {
  if (points.length <= RUN) return simplifyRun(points, tolerance);
  const kept: StrokePoint[] = [];
  for (let first = 0; first < points.length - 1; first += RUN - 1) {
    const run = simplifyRun(points.slice(first, Math.min(points.length, first + RUN)), tolerance);
    // Each run starts where the last one ended.
    kept.push(...(first === 0 ? run : run.slice(1)));
  }
  return kept;
}

/**
 * Ramer-Douglas-Peucker over one run of samples.
 */
function simplifyRun(
  points: readonly StrokePoint[],
  tolerance: number,
): StrokePoint[] {
  if (points.length <= 2 || !(tolerance > 0)) return [...points];
  // The ends are always kept; each span is split at its farthest point while that is past the
  // tolerance.
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const spans: [number, number][] = [[0, points.length - 1]];
  for (let span = spans.pop(); span !== undefined; span = spans.pop()) {
    const [first, last] = span;
    const start = points[first];
    const end = points[last];
    if (start === undefined || end === undefined) continue;
    let farthest = -1;
    let distance = tolerance;
    for (let at = first + 1; at < last; at++) {
      const point = points[at];
      if (point === undefined) continue;
      const away = segmentDistance(point.x, point.y, start.x, start.y, end.x, end.y);
      const middle = (first + last) / 2;
      const nearer = away === distance && farthest >= 0 &&
        Math.abs(at - middle) < Math.abs(farthest - middle);
      if (away > distance || nearer) {
        distance = away;
        farthest = at;
      }
    }
    // Nothing past the tolerance: the span is a straight run, and its inside points go.
    if (farthest < 0) continue;
    keep[farthest] = 1;
    spans.push([first, farthest], [farthest, last]);
  }
  return points.filter((_, at) => keep[at] === 1);
}

/**
 * Every `step`th point of `points`, the last always kept: the last resort for a stroke that is
 * still over the limit at a tolerance far past what the eye sees.
 */
function everyNth(points: readonly StrokePoint[], most: number): StrokePoint[] {
  const step = Math.ceil(points.length / most);
  const kept = points.filter((_, at) => at % step === 0);
  const last = points.at(-1);
  if (last !== undefined && kept.at(-1) !== last) {
    if (kept.length >= most) kept.pop();
    kept.push(last);
  }
  return kept;
}

/**
 * The samples of a stroke drawn at `zoom`, freed of points that are not finite and simplified to
 * half a screen pixel there; when that still leaves more than `most`, the tolerance doubles until
 * they fit (and `reduced` says so). Never more than `most` points.
 */
export function simplifyStroke(
  samples: readonly StrokePoint[],
  zoom: number,
  most = MAX_STROKE_POINTS,
): SimplifiedStroke {
  const finite = finiteSamples(samples);
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  let tolerance = SIMPLIFY_PIXELS / scale;
  let points = simplifyPoints(finite, tolerance);
  let reduced = false;
  // Twenty doublings take half a pixel past a million; past that only thinning is left.
  for (let tries = 0; points.length > most && tries < 20; tries++) {
    tolerance *= 2;
    points = simplifyPoints(finite, tolerance);
    reduced = true;
  }
  if (points.length > most) {
    points = everyNth(points, Math.max(2, most));
    reduced = true;
  }
  return { points, reduced };
}

/**
 * The end of a straight stroke from `from` towards `to`, turned to the nearest 45 degree step
 * and as long as the pointer's reach along it, as Shift holds a line (a design tool's rule).
 */
export function straightEnd(from: StrokePoint, to: StrokePoint): StrokePoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return from;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const reach = dx * Math.cos(angle) + dy * Math.sin(angle);
  const length = Math.max(0, reach);
  return {
    x: from.x + Math.cos(angle) * length,
    y: from.y + Math.sin(angle) * length,
    pressure: to.pressure,
  };
}

/**
 * The box around `points` grown by `pad` on every side, or null for no points.
 */
export function strokeBounds(points: readonly StrokePoint[], pad: number): StrokeBox | null {
  if (points.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const point of points) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  const grow = Number.isFinite(pad) && pad > 0 ? pad : 0;
  return {
    x: left - grow,
    y: top - grow,
    w: Math.max(1, right - left + grow * 2),
    h: Math.max(1, bottom - top + grow * 2),
  };
}

/**
 * The stored form of points drawn on the board: the box around them, whole units grown by half
 * the stroke's width, and each point from the box's top left corner, kept to two decimal places,
 * as one flat list of x, y and pressure. Null for no points.
 */
export function placedStroke(
  points: readonly StrokePoint[],
  width: number,
): { readonly box: StrokeBox; readonly points: readonly number[] } | null {
  const bounds = strokeBounds(points, width / 2);
  if (bounds === null) return null;
  const box = {
    x: Math.floor(bounds.x),
    y: Math.floor(bounds.y),
    w: Math.ceil(bounds.x + bounds.w) - Math.floor(bounds.x),
    h: Math.ceil(bounds.y + bounds.h) - Math.floor(bounds.y),
  };
  const flat: number[] = [];
  for (const point of points) {
    flat.push(rounded(point.x - box.x), rounded(point.y - box.y), rounded(point.pressure));
  }
  return { box, points: flat };
}

/**
 * A stored flat list of x, y and pressure read back as points; a trailing part of a point is left
 * out, and so is any point with a value that is not finite.
 */
export function strokePointsOf(flat: readonly number[]): StrokePoint[] {
  const points: StrokePoint[] = [];
  for (let at = 0; at + 2 < flat.length; at += 3) {
    const x = flat[at];
    const y = flat[at + 1];
    const pressure = flat[at + 2];
    if (x === undefined || y === undefined || pressure === undefined) continue;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(pressure)) continue;
    points.push({ x, y, pressure: strokePressure(pressure) });
  }
  return points;
}

/**
 * The most pieces one drawing is split into by one swipe of the precision eraser (#201); a swipe
 * that would cut more keeps the first ones along the line.
 */
export const MAX_ERASED_PIECES = 100;

/**
 * The distance from a point to the nearest point of a path, or Infinity for no path.
 */
function pathDistance(point: StrokePoint, path: readonly { x: number; y: number }[]): number {
  const [first] = path;
  if (first === undefined) return Infinity;
  let nearest = Math.hypot(point.x - first.x, point.y - first.y);
  for (let at = 1; at < path.length; at++) {
    const start = path[at - 1];
    const end = path[at];
    if (start === undefined || end === undefined) continue;
    const away = segmentDistance(point.x, point.y, start.x, start.y, end.x, end.y);
    if (away < nearest) nearest = away;
  }
  return nearest;
}

/**
 * The pieces of a line left when the precision eraser passes along `path` (#201): the runs of its
 * points further than `reach` from the path, every point in board units, at most
 * `MAX_ERASED_PIECES`. A line the eraser never came near comes back whole as one piece; one it
 * covered leaves none. Points or a path that are not finite are left out.
 */
export function eraseAlong(
  points: readonly StrokePoint[],
  path: readonly { readonly x: number; readonly y: number }[],
  reach: number,
): StrokePoint[][] {
  const near = Number.isFinite(reach) && reach > 0 ? reach : 0;
  const route = path.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  const pieces: StrokePoint[][] = [];
  let run: StrokePoint[] = [];
  for (const point of finiteSamples(points)) {
    if (pathDistance(point, route) <= near) {
      if (run.length > 0) pieces.push(run);
      run = [];
      if (pieces.length >= MAX_ERASED_PIECES) return pieces;
    } else run.push(point);
  }
  if (run.length > 0 && pieces.length < MAX_ERASED_PIECES) pieces.push(run);
  return pieces;
}
