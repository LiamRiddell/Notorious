/**
 * @module
 * Smart drawing (#168, ADR-0255): what a rough pen stroke is meant to be. `recognizeStroke` reads
 * the points of one stroke and answers a shape (a rectangle, an ellipse, a triangle or a diamond),
 * a straight line with or without an arrow tip, a scribble, or nothing. It is pure, deterministic
 * and local: the same points always give the same answer, no network, no model, no randomness, and
 * it costs a pass over the points plus a few thousand distance sums, well under 5 ms at the cap.
 *
 * - **Shapes.** A stroke that returns near where it began is compared with a rectangle, an ellipse,
 *   a triangle (point up or down) and a diamond fitted to its own bounding box: both ways, the
 *   mean distance between 64 evenly spaced points of the stroke and 64 of the template, taken
 *   against the box's average side. The best fit under `FIT_LIMIT` wins, and only when the next
 *   best is clearly worse (`AMBIGUITY`): a stroke that could be two shapes is left alone.
 * - **Lines.** An open stroke whose points stay near the chord from its first to its last point is
 *   a line. Past a straight shaft, a short run that turns back from the tip, never passing it, is
 *   an arrow's head, and the line gets an arrow cap.
 * - **Scribbles.** A stroke that turns back on itself at least four times and is at least three
 *   times as long as it is wide is a scribble; what it covers is for the caller to weigh.
 * - **Refusals.** More than `MAX_RECOGNIZED_POINTS` points, any point that is not a finite number
 *   within the board, a stroke smaller than `MIN_RECOGNIZED_SIZE` and a stroke that fits nothing
 *   well are all `none`: an ambiguous stroke stays a pen stroke rather than become a wrong shape.
 *
 * ```mermaid
 * flowchart TB
 *   POINTS["Stroke points"] --> CHECK{"Finite, within the board, 4 to 30,000, not tiny?"}
 *   CHECK -->|"no"| NONE["none"]
 *   CHECK -->|"yes"| SCRIBBLE{"Turns back 4 times, 3 times as long as wide?"}
 *   SCRIBBLE -->|"yes"| SCRIBBLED["scribble"]
 *   SCRIBBLE -->|"no"| CLOSED{"Ends near where it began?"}
 *   CLOSED -->|"yes"| FIT{"One clear best fit?"}
 *   FIT -->|"yes"| SHAPE["shape"]
 *   FIT -->|"no"| NONE
 *   CLOSED -->|"no"| LINE{"Straight, with or without a head?"}
 *   LINE -->|"yes"| LINED["line"]
 *   LINE -->|"no"| NONE
 * ```
 */
import { MAX_STROKE_OFFSET } from "@notorious/protocol";
import { simplifyPoints, type StrokeBox } from "./strokePoints.ts";

/**
 * The most points one stroke may hold to be read; a longer one is not recognized.
 */
export const MAX_RECOGNIZED_POINTS = 30_000;

/**
 * The smallest stroke, as the diagonal of its box in board units, that is read. A dot or a tick is
 * a pen mark, not a shape.
 */
export const MIN_RECOGNIZED_SIZE = 12;

/**
 * The shortest line, in board units, that becomes a connector.
 */
export const MIN_RECOGNIZED_LINE = 24;

/**
 * The most the mean distance between a stroke and a template may be, against the box's average
 * side, for the template to count as a fit.
 */
export const FIT_LIMIT = 0.1;

/**
 * How much worse the second best fit must be than the best, as a ratio, for the best to win.
 */
export const AMBIGUITY = 1.3;

/**
 * How far from where it began a stroke may end, against its length, and still be closed.
 */
export const CLOSURE = 0.18;

/**
 * How many times a scribble turns back on itself, at the least.
 */
export const SCRIBBLE_TURNS = 4;

/**
 * How many times longer than its box's diagonal a scribble is, at the least.
 */
export const SCRIBBLE_LENGTH = 3;

/**
 * How many points a stroke and a template are each reduced to when they are compared.
 */
const SAMPLES = 64;

/**
 * How far a line's points may stray from its chord, against the chord's length.
 */
const STRAIGHT = 0.08;

/**
 * A point of a stroke: only its place is read.
 */
export interface RecognizedPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The shapes a stroke becomes, by the names of the shapes library.
 */
export type RecognizedShape = "rectangle" | "circle" | "triangle" | "rhombus";

/**
 * What a stroke is meant to be.
 */
export type Recognition =
  | { readonly type: "none" }
  | {
    readonly type: "outline";
    readonly shape: RecognizedShape;
    readonly box: StrokeBox;
    /**
     * Whether the shape is turned upside down: a triangle drawn point down.
     */
    readonly flipY: boolean;
  }
  | {
    readonly type: "line";
    readonly from: RecognizedPoint;
    readonly to: RecognizedPoint;
    /**
     * Whether the stroke ended in an arrow's head.
     */
    readonly arrow: boolean;
  }
  | { readonly type: "scribble"; readonly box: StrokeBox };

/**
 * Nothing recognized.
 */
const NONE: Recognition = Object.freeze({ type: "none" });

/**
 * The points that are numbers within the board, in order, a repeat of the point before dropped;
 * null when any point is outside the board, since a hostile stroke is refused whole.
 */
function cleaned(points: readonly RecognizedPoint[]): RecognizedPoint[] | null {
  const kept: RecognizedPoint[] = [];
  for (const point of points) {
    // A point from outside may be anything: only an object with two numbers is read.
    if (point === null || typeof point !== "object") return null;
    const { x, y } = point;
    if (typeof x !== "number" || typeof y !== "number") return null;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (Math.abs(x) > MAX_STROKE_OFFSET || Math.abs(y) > MAX_STROKE_OFFSET) return null;
    const last = kept.at(-1);
    if (last === undefined || last.x !== x || last.y !== y) kept.push({ x, y });
  }
  return kept;
}

/**
 * The box around points.
 */
function boxOf(points: readonly RecognizedPoint[]): StrokeBox {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The length of the path through points.
 */
function pathLength(points: readonly RecognizedPoint[]): number {
  let total = 0;
  for (let at = 1; at < points.length; at++) {
    const from = points[at - 1];
    const to = points[at];
    if (from !== undefined && to !== undefined) total += Math.hypot(to.x - from.x, to.y - from.y);
  }
  return total;
}

/**
 * `count` points evenly spaced along the path through `points`, the first and last included.
 */
function resample(points: readonly RecognizedPoint[], count: number): RecognizedPoint[] {
  const first = points[0];
  if (first === undefined) return [];
  // How far along the path each point lies.
  const along: number[] = [0];
  for (let at = 1; at < points.length; at++) {
    const from = points[at - 1];
    const to = points[at];
    const step = from === undefined || to === undefined
      ? 0
      : Math.hypot(to.x - from.x, to.y - from.y);
    along.push((along[at - 1] ?? 0) + step);
  }
  const total = along.at(-1) ?? 0;
  // Then each new point is the place on the path at its share of the whole length.
  const out: RecognizedPoint[] = [];
  let at = 1;
  for (let index = 0; index < count; index++) {
    const target = total * index / (count - 1);
    while (at < points.length - 1 && (along[at] ?? 0) < target) at++;
    const from = points[at - 1] ?? first;
    const to = points[at] ?? from;
    const span = (along[at] ?? 0) - (along[at - 1] ?? 0);
    const share = span > 0 ? Math.min(1, Math.max(0, (target - (along[at - 1] ?? 0)) / span)) : 0;
    out.push({ x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share });
  }
  return out;
}

/**
 * The mean over `from` of the distance to the nearest of `to`.
 */
function meanNearest(from: readonly RecognizedPoint[], to: readonly RecognizedPoint[]): number {
  let total = 0;
  for (const point of from) {
    let nearest = Infinity;
    for (const other of to) {
      nearest = Math.min(nearest, Math.hypot(point.x - other.x, point.y - other.y));
    }
    total += nearest;
  }
  return total / from.length;
}

/**
 * A template in the unit square: the corners of a closed polygon, or null for the ellipse.
 */
interface Template {
  readonly shape: RecognizedShape;
  readonly flipY: boolean;
  readonly corners: readonly (readonly [number, number])[] | null;
}

/**
 * The shapes a closed stroke is compared with.
 */
const TEMPLATES: readonly Template[] = Object.freeze([
  {
    shape: "rectangle",
    flipY: false,
    corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
  },
  { shape: "circle", flipY: false, corners: null },
  { shape: "triangle", flipY: false, corners: [[0.5, 0], [1, 1], [0, 1]] },
  { shape: "triangle", flipY: true, corners: [[0, 0], [1, 0], [0.5, 1]] },
  {
    shape: "rhombus",
    flipY: false,
    corners: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  },
]);

/**
 * A template's outline placed in `box`, as a closed path of points.
 */
function outlineIn(template: Template, box: StrokeBox): RecognizedPoint[] {
  const unit = template.corners ?? Array.from({ length: SAMPLES }, (_, at): [number, number] => {
    const angle = Math.PI * 2 * at / SAMPLES;
    return [0.5 + Math.cos(angle) / 2, 0.5 + Math.sin(angle) / 2];
  });
  const placed = unit.map(([x, y]) => ({ x: box.x + x * box.w, y: box.y + y * box.h }));
  const first = placed[0];
  return first === undefined ? [] : [...placed, first];
}

/**
 * How far a stroke is from a template in `box`, against the box's average side: the mean of the
 * stroke's distance to the template and the template's distance to the stroke.
 */
function misfit(stroke: readonly RecognizedPoint[], template: Template, box: StrokeBox): number {
  const outline = resample(outlineIn(template, box), SAMPLES);
  const side = (box.w + box.h) / 2;
  return (meanNearest(stroke, outline) + meanNearest(outline, stroke)) / 2 / side;
}

/**
 * The shape a closed stroke is, or none when no template fits well or two fit about as well.
 */
function closedShape(points: readonly RecognizedPoint[], box: StrokeBox): Recognition {
  // A sliver, a line drawn out and back, is no outline.
  if (Math.min(box.w, box.h) < Math.max(box.w, box.h) * 0.15) return NONE;
  const stroke = resample(points, SAMPLES);
  const fits = TEMPLATES.map((template) => ({ template, error: misfit(stroke, template, box) }))
    .sort((left, right) => left.error - right.error);
  const [best, next] = fits;
  if (best === undefined || best.error > FIT_LIMIT) return NONE;
  if (next !== undefined && next.error < best.error * AMBIGUITY) return NONE;
  return {
    type: "outline",
    shape: best.template.shape,
    box,
    flipY: best.template.flipY,
  };
}

/**
 * How many times the stroke turns back on itself: corners of its simplified path that turn by
 * more than 120 degrees between two stretches each at least a tenth of the box's diagonal.
 */
function turnsBack(points: readonly RecognizedPoint[], diagonal: number): number {
  const simple = simplifyPoints(
    points.map(({ x, y }) => ({ x, y, pressure: 0.5 })),
    diagonal * 0.04,
  );
  let turns = 0;
  for (let at = 1; at < simple.length - 1; at++) {
    const before = simple[at - 1];
    const here = simple[at];
    const after = simple[at + 1];
    if (before === undefined || here === undefined || after === undefined) continue;
    const ax = here.x - before.x;
    const ay = here.y - before.y;
    const bx = after.x - here.x;
    const by = after.y - here.y;
    const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
    const short = Math.min(Math.hypot(ax, ay), Math.hypot(bx, by)) < diagonal * 0.1;
    if (!short && (ax * bx + ay * by) / lengths < -0.5) turns++;
  }
  return turns;
}

/**
 * The distance from `point` to the line through `start` along the unit vector (`ux`, `uy`), and how
 * far along it the point's foot is.
 */
function relativeTo(
  point: RecognizedPoint,
  start: RecognizedPoint,
  ux: number,
  uy: number,
): { readonly along: number; readonly across: number } {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  return { along: dx * ux + dy * uy, across: Math.abs(dx * uy - dy * ux) };
}

/**
 * Whether the points from near the tip on are an arrow's head: they never pass the tip, go back
 * between 7 and 50 percent of the line's reach and spread to its side by 4 to 45 percent.
 */
function isHead(
  tail: readonly RecognizedPoint[],
  start: RecognizedPoint,
  ux: number,
  uy: number,
  reach: number,
): boolean {
  let furthest = -Infinity;
  let back = Infinity;
  let spread = 0;
  for (const point of tail) {
    const place = relativeTo(point, start, ux, uy);
    furthest = Math.max(furthest, place.along);
    back = Math.min(back, place.along);
    spread = Math.max(spread, place.across);
  }
  return furthest <= reach * 1.03 && back >= reach * 0.5 && back <= reach * 0.93 &&
    spread >= reach * 0.04 && spread <= reach * 0.45;
}

/**
 * The line a stroke is, with or without a head, or none: a shaft that keeps near its chord to the
 * farthest point, then at most a head.
 */
function openLine(points: readonly RecognizedPoint[]): Recognition {
  const start = points[0];
  if (start === undefined) return NONE;
  let reach = 0;
  let far = start;
  for (const point of points) {
    const away = Math.hypot(point.x - start.x, point.y - start.y);
    if (away > reach) {
      reach = away;
      far = point;
    }
  }
  if (reach < MIN_RECOGNIZED_LINE) return NONE;
  const ux = (far.x - start.x) / reach;
  const uy = (far.y - start.y) / reach;
  // The shaft runs to the first point that is almost as far as the farthest; the rest is the tail.
  const tipAt = points.findIndex((point) =>
    Math.hypot(point.x - start.x, point.y - start.y) >= reach * 0.97
  );
  const shaft = points.slice(0, tipAt + 1);
  const bent = shaft.some((point) => relativeTo(point, start, ux, uy).across > reach * STRAIGHT);
  if (bent || pathLength(shaft) > reach * 1.2) return NONE;
  const tail = points.slice(tipAt);
  const arrow = pathLength(tail) >= reach * 0.1;
  if (arrow && !isHead(tail, start, ux, uy, reach)) return NONE;
  return { type: "line", from: { x: start.x, y: start.y }, to: { x: far.x, y: far.y }, arrow };
}

/**
 * What the stroke through `points` is meant to be, as the module describes. Never throws: any
 * input that cannot be read is `none`.
 */
export function recognizeStroke(points: readonly RecognizedPoint[]): Recognition {
  if (!Array.isArray(points) || points.length > MAX_RECOGNIZED_POINTS) return NONE;
  const clean = cleaned(points);
  if (clean === null || clean.length < 4) return NONE;
  const box = boxOf(clean);
  const diagonal = Math.hypot(box.w, box.h);
  if (!(diagonal >= MIN_RECOGNIZED_SIZE)) return NONE;
  const length = pathLength(clean);
  const first = clean[0];
  const last = clean.at(-1);
  if (first === undefined || last === undefined || !(length > 0)) return NONE;
  if (length >= diagonal * SCRIBBLE_LENGTH && turnsBack(clean, diagonal) >= SCRIBBLE_TURNS) {
    return { type: "scribble", box };
  }
  const gap = Math.hypot(last.x - first.x, last.y - first.y);
  return gap <= length * CLOSURE ? closedShape(clean, box) : openLine(clean);
}
