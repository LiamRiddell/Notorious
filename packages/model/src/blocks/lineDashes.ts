/**
 * @module
 * Where a dashed or dotted line is drawn (#96, ADR-0100): the runs along it, each a stretch of the
 * line from one point to another, so the canvas, the overlay and an image export draw the same
 * dashes from one place. A solid line is one run. A dash is four widths long with two widths
 * between; a dot is as long as the line is wide, drawn with round ends, with two widths between.
 * The pattern runs on round corners without starting again, so a line that bends keeps its
 * rhythm. A line so long that its dashes would number more than MAX_RUNS draws them longer, in the
 * same proportions, so no line costs more than a few thousand runs however far it reaches.
 *
 * ```mermaid
 * flowchart LR
 *   POINTS["The line's points, its width, its stroke"] --> SOLID{"stroke"}
 *   SOLID -->|"solid"| ONE["One run per stretch"]
 *   SOLID -->|"dashed, dotted"| PATTERN["Runs on, gaps off, the phase carried round corners"]
 * ```
 */
import type { BorderStyle } from "@notorious/protocol";

/**
 * A point on the board, in board units.
 */
export interface RunPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * One drawn stretch of a line, from a point to a point.
 */
export type LineRun = readonly [RunPoint, RunPoint];

/**
 * The most runs one line is cut into.
 */
export const MAX_RUNS = 4_096;

/**
 * How long a dot is, as a share of the width: so short that its round ends make it a dot.
 */
const DOT = 0.001;

/**
 * A stroke's pattern for a line `width` wide: how long each run is and each gap after it.
 */
export function dashPattern(
  stroke: BorderStyle,
  width: number,
): { readonly on: number; readonly off: number } | null {
  if (stroke === "solid") return null;
  if (stroke === "dashed") return { on: width * 4, off: width * 2 };
  // A dot's round ends add half a width either side; two widths clear lie between dots.
  return { on: width * DOT, off: width * 3 };
}

/**
 * The runs of a line through `points`, `width` wide, drawn `stroke`, as one flat list of numbers,
 * four a run (`x0, y0, x1, y1`) so a line of thousands of dashes is one array and no objects: the
 * whole line for solid, the dashes or dots for the others. A line of no length, or a width that is
 * no number above zero, has none.
 */
export function lineRuns(
  points: readonly RunPoint[],
  width: number,
  stroke: BorderStyle,
): Float64Array {
  let length = 0;
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    if (from !== undefined && to !== undefined) length += distance(from, to);
  }
  if (!(length > 0) || !Number.isFinite(length) || !(width > 0) || !Number.isFinite(width)) {
    return NO_RUNS;
  }
  const pattern = dashPattern(stroke, width);
  if (pattern === null) return whole(points);
  // Too many runs for one line: the pattern grows, in proportion, until they fit.
  const period = pattern.on + pattern.off;
  const scale = Math.max(1, length / period / MAX_RUNS);
  const on = pattern.on * scale;
  const off = pattern.off * scale;
  // A width so small its dots underflow to nothing draws the line whole rather than loop forever.
  if (!(on > 0) || !(off > 0) || !Number.isFinite(on + off)) return whole(points);
  const [from, to] = points;
  if (points.length === 2 && from !== undefined && to !== undefined) {
    return straight(from, to, length, on, off);
  }
  return patterned(points, on, off, Math.ceil(length / (on + off)) + points.length + 1);
}

/**
 * The runs along one straight stretch `length` long: a run starting every `on + off`, the last
 * cut at the end. Worked out in one pass with no corner to carry the pattern round, which is
 * every line today.
 */
function straight(
  from: RunPoint,
  to: RunPoint,
  length: number,
  on: number,
  off: number,
): Float64Array {
  const period = on + off;
  const count = Math.ceil(length / period);
  const runs = new Float64Array(count * 4);
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;
  for (let index = 0; index < count; index++) {
    const begin = index * period;
    const stop = Math.min(begin + on, length);
    const at = index * 4;
    runs[at] = from.x + ux * begin;
    runs[at + 1] = from.y + uy * begin;
    runs[at + 2] = from.x + ux * stop;
    runs[at + 3] = from.y + uy * stop;
  }
  return runs;
}

/**
 * The runs as pairs of points, for reading them.
 */
export function runPairs(runs: Float64Array): LineRun[] {
  const pairs: LineRun[] = [];
  for (let at = 0; at + 3 < runs.length; at += 4) {
    pairs.push([
      { x: runs[at] ?? 0, y: runs[at + 1] ?? 0 },
      { x: runs[at + 2] ?? 0, y: runs[at + 3] ?? 0 },
    ]);
  }
  return pairs;
}

/**
 * No runs.
 */
const NO_RUNS = new Float64Array(0);

/**
 * The distance between two points.
 */
function distance(from: RunPoint, to: RunPoint): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/**
 * Each stretch between two points of the line as a run.
 */
function whole(points: readonly RunPoint[]): Float64Array {
  const runs = new Float64Array(Math.max(0, points.length - 1) * 4);
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    if (from === undefined || to === undefined) continue;
    runs.set([from.x, from.y, to.x, to.y], (index - 1) * 4);
  }
  return runs;
}

/**
 * The runs `on` long with `off` between them along the line through `points`, the pattern carried
 * from one stretch to the next; a run across a corner is cut in two at it. `most` runs at most.
 */
function patterned(
  points: readonly RunPoint[],
  on: number,
  off: number,
  most: number,
): Float64Array {
  const runs = new Float64Array(most * 4);
  let used = 0;
  // Where in the pattern the line is: drawing or not, and how much of that part is left.
  let drawing = true;
  let left = on;
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    if (from === undefined || to === undefined) continue;
    const span = distance(from, to);
    if (!(span > 0)) continue;
    const ux = (to.x - from.x) / span;
    const uy = (to.y - from.y) / span;
    let at = 0;
    while (at < span && used + 4 <= runs.length) {
      const step = Math.min(left, span - at);
      if (drawing) {
        runs[used] = from.x + ux * at;
        runs[used + 1] = from.y + uy * at;
        runs[used + 2] = from.x + ux * (at + step);
        runs[used + 3] = from.y + uy * (at + step);
        used += 4;
      }
      at += step;
      left -= step;
      if (left <= 1e-12) {
        drawing = !drawing;
        left = drawing ? on : off;
      }
    }
  }
  return runs.subarray(0, used);
}
