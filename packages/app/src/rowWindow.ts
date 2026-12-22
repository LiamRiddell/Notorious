/**
 * @module
 * Which rows of a long list are drawn (#1446, ADR-0032): the board's panels (Activity, History,
 * Thread and Comments) draw only the rows on screen and a few past each edge, so a log of 10,000
 * entries costs the page what one of thirty does. Rows may differ in height: each is placed by the
 * height it was measured at once drawn, or its estimate until then, and the list is as tall as
 * every row would be, so the scroll bar tells the truth. Nothing here touches the page; the
 * component (virtualRows.tsx) and the History graph (historyWindow.tsx) read the page and draw.
 *
 * ```mermaid
 * flowchart LR
 *   HEIGHTS["rowHeights: measured, else estimated"] --> PLACES["RowPlaces: each row's top"]
 *   SCROLL["The scroll: top and height"] --> SPAN["rowSpan: rows in view and overscan"]
 *   PLACES --> SPAN
 *   SPAN --> DRAWN["drawnRows: the span and the focused row"]
 * ```
 */

/**
 * How many rows past each edge of the view are drawn too, so a fast scroll or a key that moves
 * to the next row never meets a gap.
 */
export const ROW_OVERSCAN = 6;

/**
 * The tallest a row is taken to be, in pixels; a measurement past it is read as this.
 */
export const MAX_ROW_HEIGHT = 1_000_000;

/**
 * The most rows a list places; a longer list is placed to this many.
 */
export const MAX_ROWS = 100_000;

/**
 * How tall the view is taken to be before it was measured (the first draw, or a page drawn on a
 * server), in pixels.
 */
export const FIRST_VIEW_HEIGHT = 800;

/**
 * How close to the end of a list, in pixels, the reader still counts as at its end, so a log
 * that follows its newest row keeps following through a rounding of the scroll.
 */
export const END_SLACK = 24;

/**
 * A height as a row is placed by: a finite number from 1 to MAX_ROW_HEIGHT, and `fallback` for
 * anything else.
 */
export function placedHeight(height: unknown, fallback: number): number {
  if (typeof height !== "number" || !Number.isFinite(height) || height < 1) {
    return Math.min(MAX_ROW_HEIGHT, Math.max(1, Number.isFinite(fallback) ? fallback : 1));
  }
  return Math.min(MAX_ROW_HEIGHT, height);
}

/**
 * Each row's height: the one it was measured at, by its key, else its estimate, each read by
 * `placedHeight`, and at most MAX_ROWS of them.
 */
export function rowHeights<Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => string,
  estimate: (row: Row) => number,
  measured: ReadonlyMap<string, number>,
): number[] {
  const heights: number[] = [];
  const count = Math.min(rows.length, MAX_ROWS);
  for (let index = 0; index < count; index++) {
    const row = rows[index];
    if (row === undefined) continue;
    const guess = placedHeight(estimate(row), 1);
    heights.push(placedHeight(measured.get(keyOf(row)), guess));
  }
  return heights;
}

/**
 * Where each row of a list sits: its top from the list's top, in pixels, found by a sum made
 * once, and the row at a point found by halving.
 */
export class RowPlaces {
  readonly #tops: Float64Array;

  constructor(heights: readonly number[]) {
    const count = Math.min(heights.length, MAX_ROWS);
    this.#tops = new Float64Array(count + 1);
    for (let index = 0; index < count; index++) {
      this.#tops[index + 1] = (this.#tops[index] ?? 0) + placedHeight(heights[index], 1);
    }
  }

  /**
   * How many rows are placed.
   */
  get count(): number {
    return this.#tops.length - 1;
  }

  /**
   * How tall every row together is, in pixels.
   */
  get height(): number {
    return this.#tops[this.#tops.length - 1] ?? 0;
  }

  /**
   * The top of row `index`, clamped to the list: 0 before the first, the list's height past
   * the last.
   */
  top(index: number): number {
    const at = Number.isFinite(index) ? Math.floor(index) : 0;
    return this.#tops[Math.min(this.count, Math.max(0, at))] ?? 0;
  }

  /**
   * The height of row `index`, or 0 for one that is not there.
   */
  heightOf(index: number): number {
    if (!Number.isFinite(index) || index < 0 || index >= this.count) return 0;
    return this.top(index + 1) - this.top(index);
  }

  /**
   * The row under `offset` pixels from the list's top: the first for an offset above it, the
   * last for one below it, and 0 in an empty list.
   */
  indexAt(offset: number): number {
    if (this.count === 0) return 0;
    const at = Number.isFinite(offset) ? offset : 0;
    let low = 0;
    let high = this.count - 1;
    // The last row whose top is at or above the offset.
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((this.#tops[middle] ?? 0) <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  }
}

/**
 * The rows to draw: the first and one past the last.
 */
export interface RowSpan {
  readonly first: number;
  readonly end: number;
}

/**
 * The rows a view `height` tall, scrolled `top` pixels into the list, shows, and `overscan`
 * more past each edge, clamped to the list. A top or height that is not a finite number reads as
 * 0 and FIRST_VIEW_HEIGHT, so hostile input draws a screenful and never every row.
 */
export function rowSpan(
  places: RowPlaces,
  top: number,
  height: number,
  overscan: number = ROW_OVERSCAN,
): RowSpan {
  if (places.count === 0) return { first: 0, end: 0 };
  const from = Number.isFinite(top) ? Math.max(0, top) : 0;
  const tall = Number.isFinite(height) && height > 0 ? height : FIRST_VIEW_HEIGHT;
  const extra = Number.isFinite(overscan) ? Math.min(100, Math.max(0, Math.floor(overscan))) : 0;
  const first = Math.max(0, places.indexAt(from) - extra);
  const end = Math.min(places.count, places.indexAt(from + tall) + 1 + extra);
  return { first, end: Math.max(first, end) };
}

/**
 * The rows a list shows before its view was measured: the first screenful, or, for a list that
 * follows its newest row, the last.
 */
export function firstSpan(places: RowPlaces, follow: boolean): RowSpan {
  const top = follow ? Math.max(0, places.height - FIRST_VIEW_HEIGHT) : 0;
  return rowSpan(places, top, FIRST_VIEW_HEIGHT);
}

/**
 * Whether two spans draw the same rows.
 */
export function sameSpan(one: RowSpan, other: RowSpan): boolean {
  return one.first === other.first && one.end === other.end;
}

/**
 * The rows drawn, in their order: the span, and the row that holds the keyboard when it is
 * outside it, so scrolling it out of view never takes focus away nor changes what a screen
 * reader is on. A kept row that is not in the list is left out.
 */
export function drawnRows(span: RowSpan, kept: number | null, count: number): number[] {
  const total = Number.isFinite(count) ? Math.max(0, Math.min(MAX_ROWS, Math.floor(count))) : 0;
  const first = Math.max(0, Math.min(total, span.first));
  const end = Math.max(first, Math.min(total, span.end));
  const drawn: number[] = [];
  const keep = kept !== null && Number.isInteger(kept) && kept >= 0 && kept < total ? kept : null;
  if (keep !== null && keep < first) drawn.push(keep);
  for (let index = first; index < end; index++) drawn.push(index);
  if (keep !== null && keep >= end) drawn.push(keep);
  return drawn;
}

/**
 * The row a key moves to from row `at` of `count`: Up and Down one row, Home and End to the
 * ends, and null for any other key or an empty list.
 */
export function steppedIndex(at: number, key: string, count: number): number | null {
  if (!Number.isFinite(count) || count < 1) return null;
  const last = Math.min(MAX_ROWS, Math.floor(count)) - 1;
  const from = Number.isFinite(at) ? Math.min(last, Math.max(0, Math.floor(at))) : 0;
  if (key === "ArrowDown") return Math.min(last, from + 1);
  if (key === "ArrowUp") return Math.max(0, from - 1);
  if (key === "Home") return 0;
  if (key === "End") return last;
  return null;
}

/**
 * Where a view `height` tall, scrolled `top` pixels into the list, scrolls so row `index` is in
 * full view: no further than it must, so a row already in view leaves the list where it is.
 */
export function topShowing(places: RowPlaces, index: number, top: number, height: number): number {
  const rowTop = places.top(index);
  const rowEnd = rowTop + places.heightOf(index);
  const from = Number.isFinite(top) ? Math.max(0, top) : 0;
  const tall = Number.isFinite(height) && height > 0 ? height : FIRST_VIEW_HEIGHT;
  if (rowTop < from) return rowTop;
  if (rowEnd > from + tall) return Math.max(0, rowEnd - tall);
  return from;
}

/**
 * Whether a scroller `scrollTop` down, `clientHeight` tall and `scrollHeight` long shows its end,
 * within END_SLACK. A scroller with nothing to scroll is at its end.
 */
export function atEnd(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  if (![scrollTop, clientHeight, scrollHeight].every(Number.isFinite)) return true;
  return scrollTop + clientHeight >= scrollHeight - END_SLACK;
}

/**
 * A row a reader is looking at, so the list can keep it where it was when rows above it change:
 * the row, by its key, and how far its top sits above the view's top.
 */
export interface RowAnchor {
  readonly key: string;
  readonly above: number;
}

/**
 * The anchors of a view `height` tall, scrolled `top` pixels into the list (negative while the
 * list starts below the view's top): the rows at its middle, its top and its bottom, without
 * repeats. The middle first, where the reader is reading; the others in case it went, or took a
 * new key (the newest burst gaining a later change). None for an empty list.
 */
export function anchorsOf(
  places: RowPlaces,
  top: number,
  height: number,
  keyAt: (index: number) => string | undefined,
): RowAnchor[] {
  if (places.count === 0 || !Number.isFinite(top)) return [];
  const tall = Number.isFinite(height) && height > 1 ? height : 1;
  const anchors: RowAnchor[] = [];
  for (const point of [top + tall / 2, top, top + tall - 1]) {
    const index = places.indexAt(Math.max(0, point));
    const key = keyAt(index);
    if (key === undefined || anchors.some((anchor) => anchor.key === key)) continue;
    anchors.push({ key, above: top - places.top(index) });
  }
  return anchors;
}

/**
 * Where the view scrolls to, in the list's pixels, so the first anchor still in the list is where
 * it was after rows were added above it or measured again; null when none is left.
 */
export function anchoredTop(
  places: RowPlaces,
  anchors: readonly RowAnchor[],
  indexOf: (key: string) => number | undefined,
): number | null {
  for (const anchor of anchors) {
    const index = indexOf(anchor.key);
    if (index !== undefined && Number.isFinite(anchor.above)) {
      return places.top(index) + anchor.above;
    }
  }
  return null;
}

/**
 * Whether the reader's noted place still holds: the scroller is where it was noted (within half
 * a pixel) and one of the noted rows is still in the list. While it holds, the noted rows stay
 * the anchors, so rows measured between them and the row now in the middle never move what the
 * reader was looking at (#3279).
 */
export function placeHeld(
  places: RowPlaces,
  anchors: readonly RowAnchor[],
  scrollTop: number,
  notedScrollTop: number,
  indexOf: (key: string) => number | undefined,
): boolean {
  return Math.abs(scrollTop - notedScrollTop) < 0.5 &&
    anchoredTop(places, anchors, indexOf) !== null;
}
