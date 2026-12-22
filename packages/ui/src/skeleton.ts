/**
 * @module
 * Where a skeleton's bars go (ADR-0434): the quiet shapes a block's body draws in its stored box
 * while its content is still loading. A skeleton is rows (a table's), lines (a document's text),
 * cells (a grid's) or nodes (a map's), worked out from the box and a count, and nothing else: it
 * draws no header (the board draws the block header above the box, #1934) and never changes the
 * box. The page's React part (`Skeleton`, src/react/contentParts.tsx) and the canvas, which draws
 * the same bars at the middle and far levels of detail, both read these numbers, so a skeleton
 * looks the same wherever it is drawn.
 *
 * Every number is a kit token: `skeleton-gap` insets the bars and parts them, `skeleton-line` is
 * one line of body text and `skeleton-bar` the thickness of a line's bar. A bar never leaves the
 * box, the count is cut to what fits and to `SKELETON_MOST_BARS`, and a box or count that is not
 * a finite number draws no bars, so hostile index fields never draw outside a block or stall a
 * frame.
 *
 * ```mermaid
 * flowchart LR
 *   BOX["Stored box and count"] --> FIT["Cut to what fits, at most SKELETON_MOST_BARS"]
 *   FIT --> SHAPE{"rows, lines, cells or nodes"}
 *   SHAPE --> BARS["Bars on whole pixels inside the box"]
 *   BARS --> PAGE["Skeleton on the page"]
 *   BARS --> CANVAS["Bars on the canvas"]
 * ```
 */
import { SIZE_TOKENS } from "./sizeTokens.ts";

/**
 * What a skeleton stands in for: a table's rows, a document's lines, a grid's cells or a map's
 * nodes.
 */
export type SkeletonShape = "rows" | "lines" | "cells" | "nodes";

/**
 * Every shape, in the order the stories show them.
 */
export const SKELETON_SHAPES: readonly SkeletonShape[] = Object.freeze([
  "rows",
  "lines",
  "cells",
  "nodes",
]);

/**
 * The most bars one skeleton draws, whatever the count says: a block's skeleton is a sign of
 * what is coming, not a copy of it, so a summary claiming a million rows costs no more than one
 * claiming forty.
 */
export const SKELETON_MOST_BARS = 400;

/**
 * The gap between bars, and the bars' inset from the box's edge (`skeleton-gap`).
 */
export const SKELETON_GAP = SIZE_TOKENS["skeleton-gap"];

/**
 * One line of body text (`skeleton-line`).
 */
export const SKELETON_LINE = SIZE_TOKENS["skeleton-line"];

/**
 * The thickness of a line's bar and a cell's bar (`skeleton-bar`).
 */
export const SKELETON_BAR = SIZE_TOKENS["skeleton-bar"];

/**
 * A row's height when the caller does not give one: a table's row (`control-sm`).
 */
export const SKELETON_ROW = SIZE_TOKENS["control-sm"];

/**
 * A node's height (`chip-md`), and its widest.
 */
const NODE_HEIGHT = SIZE_TOKENS["chip-md"];
const NODE_WIDTH = SIZE_TOKENS["start-card-width"];

/**
 * The narrowest cell a grid's skeleton draws when the caller names no column count.
 */
const CELL_LEAST = SIZE_TOKENS["start-card-width"] / 2;

/**
 * What a skeleton is drawn from: its shape, the block's box in board pixels, and how many of the
 * shape the block's index fields say it holds. `rowHeight` is the owner's row height, for rows and
 * cells; `columns` is a grid's column count.
 */
export interface SkeletonRequest {
  readonly shape: SkeletonShape;
  readonly width: number;
  readonly height: number;
  readonly count: number;
  readonly rowHeight?: number;
  readonly columns?: number;
}

/**
 * One bar: its place inside the box, in board pixels from the box's top start corner, and its
 * ends, square (`xs` radius) or round (a node's pill).
 */
export interface SkeletonBar {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly round: boolean;
}

/**
 * `value` as a size: a finite number at or above 0, else 0.
 */
function sizeOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * `value` as a whole count from 0 to `most`, else 0.
 */
function countOf(value: unknown, most: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.floor(value), Math.max(0, Math.floor(most)), SKELETON_MOST_BARS);
}

/**
 * A row's pitch: the owner's row height when it is a usable size, else `SKELETON_ROW`.
 */
function pitchOf(rowHeight: unknown): number {
  const given = sizeOf(rowHeight);
  return given >= SKELETON_BAR + 1 ? given : SKELETON_ROW;
}

/**
 * A bar on whole pixels, cut to the box.
 */
function bar(
  box: { readonly width: number; readonly height: number },
  place: SkeletonBar,
): SkeletonBar | null {
  const x = Math.round(place.x);
  const y = Math.round(place.y);
  const width = Math.min(Math.round(place.width), Math.floor(box.width) - x);
  const height = Math.min(Math.round(place.height), Math.floor(box.height) - y);
  if (width < 1 || height < 1 || x < 0 || y < 0) return null;
  return { x, y, width, height, round: place.round };
}

/**
 * `length` values, made from their index.
 */
function times<T>(length: number, make: (index: number) => T): T[] {
  const made: T[] = [];
  for (let index = 0; index < length; index += 1) made.push(make(index));
  return made;
}

/**
 * A table's rows: full-width bars one row apart, each a row less the gap.
 */
function rowBars(inner: Inner, count: number, pitch: number): SkeletonBar[] {
  const fits = Math.floor((inner.height + SKELETON_GAP) / pitch);
  return times(countOf(count, fits), (index) => ({
    x: SKELETON_GAP,
    y: SKELETON_GAP + index * pitch,
    width: inner.width,
    height: pitch - SKELETON_GAP,
    round: false,
  }));
}

/**
 * A document's lines: one bar a line, centered in it; a paragraph's last line is shorter.
 */
function lineBars(inner: Inner, count: number): SkeletonBar[] {
  const fits = Math.floor(inner.height / SKELETON_LINE);
  const lines = countOf(count, fits);
  return times(lines, (index) => ({
    x: SKELETON_GAP,
    y: SKELETON_GAP + index * SKELETON_LINE + (SKELETON_LINE - SKELETON_BAR) / 2,
    width: lines > 1 && index === lines - 1 ? inner.width * 0.6 : inner.width,
    height: SKELETON_BAR,
    round: false,
  }));
}

/**
 * A grid's cells: a bar in each cell, row after row, centered in the row.
 */
function cellBars(inner: Inner, count: number, pitch: number, columns: unknown): SkeletonBar[] {
  const asked = countOf(columns, SKELETON_MOST_BARS);
  const across = Math.max(1, asked > 0 ? asked : Math.floor(inner.width / CELL_LEAST));
  const cell = (inner.width + SKELETON_GAP) / across;
  const rows = Math.floor((inner.height + SKELETON_GAP) / pitch);
  return times(countOf(count, rows * across), (index) => ({
    x: SKELETON_GAP + (index % across) * cell,
    y: SKELETON_GAP + Math.floor(index / across) * pitch +
      (pitch - SKELETON_GAP - SKELETON_BAR) / 2,
    width: cell - SKELETON_GAP,
    height: SKELETON_BAR,
    round: false,
  }));
}

/**
 * A map's nodes: pills in rows, as many across as fit.
 */
function nodeBars(inner: Inner, count: number): SkeletonBar[] {
  const width = Math.min(NODE_WIDTH, inner.width);
  const across = Math.max(1, Math.floor((inner.width + SKELETON_GAP) / (width + SKELETON_GAP)));
  const rows = Math.floor((inner.height + SKELETON_GAP) / (NODE_HEIGHT + SKELETON_GAP));
  return times(countOf(count, rows * across), (index) => ({
    x: SKELETON_GAP + (index % across) * (width + SKELETON_GAP),
    y: SKELETON_GAP + Math.floor(index / across) * (NODE_HEIGHT + SKELETON_GAP),
    width,
    height: NODE_HEIGHT,
    round: true,
  }));
}

/**
 * The box less its inset on every side.
 */
interface Inner {
  readonly width: number;
  readonly height: number;
}

/**
 * The bars of a skeleton, inside its box, at most `SKELETON_MOST_BARS`. A box too small for one
 * bar, an unknown shape, or a box or count that is not a finite number draws none.
 */
export function skeletonBars(request: SkeletonRequest): readonly SkeletonBar[] {
  const box = { width: sizeOf(request.width), height: sizeOf(request.height) };
  const inner = { width: box.width - 2 * SKELETON_GAP, height: box.height - 2 * SKELETON_GAP };
  if (inner.width < 1 || inner.height < 1) return [];
  const pitch = pitchOf(request.rowHeight);
  const places = request.shape === "rows"
    ? rowBars(inner, request.count, pitch)
    : request.shape === "lines"
    ? lineBars(inner, request.count)
    : request.shape === "cells"
    ? cellBars(inner, request.count, pitch, request.columns)
    : request.shape === "nodes"
    ? nodeBars(inner, request.count)
    : [];
  const bars: SkeletonBar[] = [];
  for (const place of places) {
    const drawn = bar(box, place);
    if (drawn !== null) bars.push(drawn);
  }
  return bars;
}
