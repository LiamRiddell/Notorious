/**
 * @module
 * Judges the lines a window paints over a shape (#1825) from the painted pixels and the outline the
 * shape is drawn with: whether a line runs along the whole outline, and whether anything is painted
 * where no line belongs, such as the shape's box. The pixels are what a person sees, so a line that
 * is worked out right and painted wrong does not pass.
 */
import type { Picture } from "../../tools/smoke/pictureFile.ts";
import type { Box } from "../runner/dimming.ts";
import { ScenarioError } from "../runner/gherkin.ts";

/**
 * A point on the page, in pixels.
 */
export type Point = readonly [x: number, y: number];

/**
 * How far a line's distance from the outline may be off the distance asked for, in pixels: its own
 * width and the rounding to whole pixels.
 */
const NEAR = 3;

/**
 * How far past twice its distance a line may reach at a sharp corner, in pixels. Twice is where the
 * app cuts a corner flat.
 */
const CORNER_ROOM = 5;

/**
 * The least width and height of a dot, a handle or a name tag, in pixels. A line is thinner one way
 * or mostly empty inside its own box.
 */
const MARK_SIDE = 8;

/**
 * The share of its own box a patch of paint fills when it is a dot, a handle or a name tag.
 */
const SOLID = 0.6;

/**
 * How far the square read in the middle of a handle reaches from its center pixel, in pixels. A
 * handle is round and sits up to a pixel inside its corner, so a larger square would leave it.
 */
const HANDLE_MIDDLE = 2;

/**
 * The least change of color that is an edge and not the picture's own noise.
 */
const CHANGED = 6;

/**
 * How far inside the true curve a row starts looking for the edge, in pixels: past any border.
 */
const EDGE_ROOM = 40;

/**
 * How far from an oval's curve its line is looked for, in pixels: nearer than the dots beside it.
 */
const LINE_ROOM = 8;

/**
 * How much further than its line a point of the outline is from a handle that still hides the line
 * there, in pixels.
 */
const HANDLE_ROOM = 6;

/**
 * What the lines painted over a shape do.
 */
export interface LineReading {
  /**
   * The share of the outline that has a line at the distance asked for, from 0 to 1.
   */
  readonly followed: number;
  /**
   * How many painted pixels of a line are away from the outline.
   */
  readonly astray: number;
}

/**
 * The pixels of the patch `start` is in, taken out of `left`. Pixels that touch at a corner are of
 * one patch.
 */
function takePatch(left: Map<string, Point>, start: Point): Point[] {
  const patch: Point[] = [];
  const waiting: Point[] = [start];
  left.delete(start.join());
  for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
    patch.push(at);
    // The nine places around the pixel, itself among them, which is no longer in `left`.
    for (let around = 0; around < 9; around++) {
      const key = [at[0] + (around % 3) - 1, at[1] + Math.floor(around / 3) - 1].join();
      const next = left.get(key);
      if (next === undefined) continue;
      left.delete(key);
      waiting.push(next);
    }
  }
  return patch;
}

/**
 * Whether `patch` is a dot, a handle or a name tag: solid, and wide both ways.
 */
function isMark(patch: readonly Point[]): boolean {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of patch) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const width = right - left + 1;
  const height = bottom - top + 1;
  return Math.min(width, height) >= MARK_SIDE && patch.length >= width * height * SOLID;
}

/**
 * The pixels of `painted` that are lines: every patch that is not a dot, a handle or a name tag.
 */
export function linePixels(painted: readonly Point[]): Point[] {
  const left = new Map(painted.map((point) => [point.join(), point]));
  const lines: Point[] = [];
  for (const point of painted) {
    if (!left.has(point.join())) continue;
    const patch = takePatch(left, point);
    if (!isMark(patch)) lines.push(...patch);
  }
  return lines;
}

/**
 * How far `from` is from the nearest of `points`, in pixels, and `Infinity` when there are none.
 */
function nearest(from: Point, points: readonly Point[]): number {
  let least = Infinity;
  for (const [x, y] of points) least = Math.min(least, Math.hypot(x - from[0], y - from[1]));
  return least;
}

/**
 * Reads how the lines of `painted` lie against `outline`, whose points are at most a few pixels
 * apart, for a line meant to run `distance` pixels from it. The outline is not read by the places in
 * `covered`, where a handle hides the line. Throws `scenario.invalid` when there is
 * no outline to compare with, which would pass for any line.
 */
export function readLine(
  painted: readonly Point[],
  outline: readonly Point[],
  distance: number,
  covered: readonly Point[] = [],
): LineReading {
  if (outline.length < 3) {
    throw new ScenarioError("scenario.invalid", "The page draws no shape to compare the line with");
  }
  const lines = linePixels(painted);
  const open = outline.filter((point) => nearest(point, covered) > distance + HANDLE_ROOM);
  if (open.length === 0) throw new ScenarioError("scenario.invalid", "Handles cover the outline");
  const followed = open.filter((point) => Math.abs(nearest(point, lines) - distance) <= NEAR);
  const astray = lines.filter((pixel) =>
    nearest(pixel, outline) > Math.abs(distance) * 2 + CORNER_ROOM
  );
  return { followed: followed.length / open.length, astray: astray.length };
}

/**
 * The middles of the eight handles around `box`, `reach` pixels outside it: corners and sides.
 */
export function handlePlaces(box: Box, reach: number): Point[] {
  const columns = [box.x - reach, box.x + box.width / 2, box.x + box.width + reach];
  const rows = [box.y - reach, box.y + box.height / 2, box.y + box.height + reach];
  return columns.flatMap((x, column) =>
    rows.flatMap((y, row): Point[] => column === 1 && row === 1 ? [] : [[x, y]])
  );
}

/**
 * How many of the four corners of `box`, each `reach` pixels further out, have a handle painted on
 * them.
 */
export function handlesOnCorners(painted: readonly Point[], box: Box, reach: number): number {
  const keys = new Set(painted.map((point) => point.join()));
  const side = HANDLE_MIDDLE * 2 + 1;
  const columns = [box.x - reach, box.x + box.width + reach];
  const rows = [box.y - reach, box.y + box.height + reach];
  const corners = columns.flatMap((x) => rows.map((y) => [Math.floor(x), Math.floor(y)] as const));
  return corners.filter(([x, y]) => {
    let lit = 0;
    for (let at = 0; at < side * side; at++) {
      const column = x - HANDLE_MIDDLE + (at % side);
      if (keys.has([column, y - HANDLE_MIDDLE + Math.floor(at / side)].join())) lit++;
    }
    return lit === side * side;
  }).length;
}

/**
 * How different two colors are, added up over red, green and blue.
 */
function apart(picture: Picture, x: number, y: number, from: readonly number[]): number {
  const at = (y * picture.keptWidth + x) * 4;
  return from.reduce(
    (sum, part, index) => sum + Math.abs((picture.pixels[at + index] ?? 0) - part),
    0,
  );
}

/**
 * Where on row `y` the color at `inside` ends, going right, to a part of a pixel: the pixel in which
 * the color changes is shared between the two sides by how far it has changed. Null when it never
 * changes.
 */
function edgeOnRow(picture: Picture, inside: number, y: number): number | null {
  const at = (y * picture.keptWidth + inside) * 4;
  const color = [...picture.pixels.subarray(at, at + 3)];
  for (let x = inside + 1; x < picture.keptWidth - 2; x++) {
    const here = apart(picture, x, y, color);
    if (here <= CHANGED) continue;
    // The color past the edge is whole one pixel on, since an edge this steep blurs one pixel.
    const past = Math.max(here, apart(picture, x + 1, y, color));
    return x + 1 - here / past;
  }
  return null;
}

/**
 * How far the right edge of an oval that fills `box` is from its true curve at its worst, in
 * pixels, read from `picture` in the rows from `top` to `bottom`. A curve drawn as straight sides is
 * out by the depth of a side. The edge is compared with the curve moved sideways to fit it best, so
 * a border's width does not count. Throws `scenario.invalid` when a row shows no edge.
 */
export function curveError(picture: Picture, box: Box, top: number, bottom: number): number {
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const out: number[] = [];
  for (let y = Math.round(top); y < bottom; y++) {
    const across = (y + 0.5 - middle.y) / (box.height / 2);
    const curve = middle.x + Math.sqrt(1 - across * across) * box.width / 2;
    const edge = edgeOnRow(picture, Math.round(curve) - EDGE_ROOM, y);
    if (edge === null || !Number.isFinite(curve)) {
      throw new ScenarioError("scenario.invalid", `Row ${y} of the picture shows no edge`);
    }
    out.push(edge - curve);
  }
  if (out.length === 0) throw new ScenarioError("scenario.invalid", "No row was read");
  return (Math.max(...out) - Math.min(...out)) / 2;
}

/**
 * How far `outline` is from the true oval that fills `box` at its worst, in pixels. The points lie
 * on the sides between corners too, so one straight side in a curve shows. Throws
 * `scenario.invalid` when there is no outline to read.
 */
export function ovalError(outline: readonly Point[], box: Box): number {
  if (outline.length < 3) throw new ScenarioError("scenario.invalid", "No outline was read");
  const half = { x: box.width / 2, y: box.height / 2 };
  const middle = { x: box.x + half.x, y: box.y + half.y };
  return outline.reduce((worst, [x, y]) => {
    const share = Math.hypot((x - middle.x) / half.x, (y - middle.y) / half.y);
    return Math.max(worst, Math.abs(share - 1) * Math.max(half.x, half.y));
  }, 0);
}

/**
 * How far the line painted over the right edge of an oval that fills `box` is from the oval's true
 * curve at its worst, in pixels, read in the rows from `top` to `bottom`. Each row's place is the
 * middle of what is painted near the curve, and the whole may lie to one side, as in `curveError`.
 * Infinity when a row has no line that near.
 */
export function lineCurveError(
  painted: readonly Point[],
  box: Box,
  top: number,
  bottom: number,
): number {
  const half = { x: box.width / 2, y: box.height / 2 };
  const rows = new Map<number, { sum: number; count: number }>();
  for (const [x, y] of painted) {
    if (y < top || y >= bottom) continue;
    const across = (y + 0.5 - box.y - half.y) / half.y;
    const out = x + 0.5 - (box.x + half.x + Math.sqrt(1 - across * across) * half.x);
    if (!(Math.abs(out) <= LINE_ROOM)) continue;
    const row = rows.get(y) ?? { sum: 0, count: 0 };
    rows.set(y, { sum: row.sum + out, count: row.count + 1 });
  }
  if (rows.size === 0 || rows.size < bottom - top) return Infinity;
  const places = [...rows.values()].map(({ sum, count }) => sum / count);
  return (Math.max(...places) - Math.min(...places)) / 2;
}
