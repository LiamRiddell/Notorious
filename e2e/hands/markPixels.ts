/**
 * @module
 * Reads the marks the board draws over itself from a picture of the window (#1831): how wide a
 * round handle or dot is, and in which colors. It reads the pixels as they were painted, so a
 * mark that has the right number in the code and is painted otherwise does not pass.
 */
import { type Picture, pixelAt } from "../../tools/smoke/pictureFile.ts";
import { ScenarioError } from "../runner/gherkin.ts";

/**
 * Red, green and blue, each from 0 to 255.
 */
export type Color = readonly [number, number, number];

/**
 * A place in the window, in pixels.
 */
export interface Place {
  readonly x: number;
  readonly y: number;
}

/**
 * A round mark as it was painted: the color of its middle, that of the edge round it, and how far
 * across the middle reaches before the edge starts, in pixels.
 */
export interface RoundMark {
  readonly fill: Color;
  readonly edge: Color;
  readonly across: number;
}

/**
 * The part of a circle a mark is read in, in degrees, clockwise from the right as the window
 * counts. A narrow part keeps clear of a line or an outline that runs into the mark.
 */
export interface Sector {
  readonly from: number;
  readonly to: number;
}

/**
 * How far from its middle a mark is read, in pixels: past a hovered dot, the widest mark.
 */
const READ_OUT_TO = 13;

/**
 * How far apart two readings on the way out are, in pixels, and how many directions are read.
 */
const READ_STEP = 0.25;
const DIRECTIONS = 9;

/**
 * How far a color may be from another and still be the same one, as `farApart` counts. Smoothing
 * at an edge that falls between two pixels moves a color less than this.
 */
export const SAME_COLOR = 48;

/**
 * How far apart two colors are: their distance in red, green and blue.
 */
export function farApart(one: Color, other: Color): number {
  return Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]);
}

/**
 * The color of `picture` at `at`, between pixels when `at` is. Throws `scenario.invalid` outside
 * the picture.
 */
export function colorAt(picture: Picture, at: Place): Color {
  const left = Math.floor(at.x - 0.5);
  const top = Math.floor(at.y - 0.5);
  const right = at.x - 0.5 - left;
  const down = at.y - 0.5 - top;
  const parts: readonly (readonly [number, number, number])[] = [
    [left, top, (1 - right) * (1 - down)],
    [left + 1, top, right * (1 - down)],
    [left, top + 1, (1 - right) * down],
    [left + 1, top + 1, right * down],
  ];
  const sum: [number, number, number] = [0, 0, 0];
  for (const [x, y, share] of parts) {
    const pixel = pixelAt(picture, x, y);
    if (pixel === null) {
      throw new ScenarioError("scenario.invalid", `The picture does not reach ${at.x}, ${at.y}`);
    }
    for (const channel of [0, 1, 2] as const) sum[channel] += pixel[channel] * share;
  }
  return sum;
}

/**
 * The colors on the way out from `middle`, each the mean of the directions in `sector`.
 */
function wayOut(picture: Picture, middle: Place, sector: Sector): Color[] {
  const colors: Color[] = [];
  for (let out = 0; out <= READ_OUT_TO; out += READ_STEP) {
    const sum: [number, number, number] = [0, 0, 0];
    for (let each = 0; each < DIRECTIONS; each++) {
      const degrees = sector.from + (sector.to - sector.from) * (each / (DIRECTIONS - 1));
      const turn = degrees * Math.PI / 180;
      const color = colorAt(picture, {
        x: middle.x + Math.cos(turn) * out,
        y: middle.y + Math.sin(turn) * out,
      });
      for (const channel of [0, 1, 2] as const) sum[channel] += color[channel] / DIRECTIONS;
    }
    colors.push(sum);
  }
  return colors;
}

/**
 * The round mark whose middle is `middle`, read in `sector`. Its edge is the color on the way out
 * that is unlike both the middle and what lies outside. When there is no mark, one color all the
 * way out, `across` is 0.
 */
export function roundMarkAt(picture: Picture, middle: Place, sector: Sector): RoundMark {
  const colors = wayOut(picture, middle, sector);
  const fill = colors[0] ?? [0, 0, 0];
  const outside = colors.at(-1) ?? fill;
  const end = colors.findIndex((color) => farApart(color, fill) > SAME_COLOR);
  let edge = fill;
  let unlike = -1;
  for (const color of colors) {
    const both = Math.min(farApart(color, fill), farApart(color, outside));
    if (both > unlike) [unlike, edge] = [both, color];
  }
  return { fill, edge, across: end < 0 ? 0 : end * READ_STEP * 2 };
}

/**
 * How far from where a ring should be its pixels are looked for, in pixels.
 */
const RING_WITHIN = 7;

/**
 * The middle of the ring of `color` painted close to `near`: the mean of its pixels. A block's
 * handle sits on its outline, which is moved to whole pixels, so its middle is up to a pixel from
 * the block's own corner. Answers `near` when no such ring is there, so what is there is read.
 */
export function middleOfRing(picture: Picture, near: Place, color: Color): Place {
  let count = 0, across = 0, down = 0;
  for (let top = -RING_WITHIN; top <= RING_WITHIN; top++) {
    for (let left = -RING_WITHIN; left <= RING_WITHIN; left++) {
      // Pixels are read at their middles, where a color is not mixed with its neighbor's.
      const at = { x: Math.floor(near.x) + left + 0.5, y: Math.floor(near.y) + top + 0.5 };
      if (Math.hypot(at.x - near.x, at.y - near.y) > RING_WITHIN) continue;
      if (farApart(colorAt(picture, at), color) > SAME_COLOR) continue;
      count++;
      across += at.x;
      down += at.y;
    }
  }
  return count === 0 ? near : { x: across / count, y: down / count };
}

/**
 * The middle of the first stretch of `color` at least `least` pixels long on the straight way from
 * `from` to `to`, or null when there is none.
 */
export function middleOfStretch(
  picture: Picture,
  from: Place,
  to: Place,
  color: Color,
  least: number,
): Place | null {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const along = (at: number): Place => ({
    x: from.x + (to.x - from.x) * (at / length),
    y: from.y + (to.y - from.y) * (at / length),
  });
  let start: number | null = null;
  for (let at = 0; at <= length + READ_STEP; at += READ_STEP) {
    const same = at <= length && farApart(colorAt(picture, along(at)), color) <= SAME_COLOR;
    if (same) {
      start ??= at;
      continue;
    }
    if (start !== null && at - start >= least) return along((start + at - READ_STEP) / 2);
    start = null;
  }
  return null;
}

/**
 * How well `one` reads on `other`: the contrast ratio of WCAG 2, from 1 to 21.
 */
export function contrastOf(one: Color, other: Color): number {
  const light = (color: Color): number => {
    const [red, green, blue] = color.map((part) => {
      const share = part / 255;
      return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
  };
  const [lighter, darker] = [light(one), light(other)].sort((first, second) => second - first);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}
