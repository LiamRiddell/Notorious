/**
 * @module
 * The page side of drawing only the rows on screen (#1446): `useRowWindow` finds the element
 * that scrolls (the list's own, or the panel body around it), reads where it is scrolled, measures
 * each row it draws with one ResizeObserver, and answers which rows to draw (rowWindow.ts). It
 * keeps the reader's place: a list that follows its newest row stays at its end while the reader
 * is there, and rows added or measured above the view never move what the reader is looking at.
 * Scrolling is answered at once, never in a transition, so the rows a key or a wheel moves to are
 * drawn in the next frame; a list following its end is taken there at the start of the frame
 * after a draw, before it is painted, so the draws new rows bring never force a layout of their
 * own.
 *
 * ```mermaid
 * flowchart LR
 *   SCROLL["The scroller's scroll and size"] --> VIEW["The view, in the list's pixels"]
 *   OBSERVER["ResizeObserver on each row drawn"] --> MEASURED["Measured heights by key"]
 *   MEASURED --> PLACES["RowPlaces"]
 *   VIEW --> SPAN["The rows drawn"]
 *   PLACES --> SPAN
 *   PLACES -->|"after each draw"| KEEP["Follow the end, or keep the anchor row in place"]
 * ```
 */
import { type RefObject, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  anchoredTop,
  anchorsOf,
  atEnd,
  drawnRows,
  firstSpan,
  MAX_ROWS,
  placeHeld,
  type RowAnchor,
  rowHeights,
  RowPlaces,
  type RowSpan,
  rowSpan,
  sameSpan,
  topShowing,
} from "./rowWindow.ts";

/**
 * How near the list's first row, in pixels, the view counts as at its start, where a log asks for
 * its earlier rows.
 */
export const START_REACH = 600;

/**
 * What a windowed list is drawn from.
 */
export interface RowWindowOptions<Row> {
  readonly rows: readonly Row[];
  /**
   * A row's key: the same for the same row across draws, unique in the list.
   */
  readonly keyOf: (row: Row) => string;
  /**
   * A row's height before it was measured, in pixels.
   */
  readonly estimate: (row: Row) => number;
  /**
   * The newest row is last: the list opens at its end and stays there while the reader is.
   */
  readonly follow: boolean;
  /**
   * The list scrolls itself (`scroller` is set by the caller); otherwise the nearest ancestor
   * that scrolls is found.
   */
  readonly own: boolean;
  /**
   * Rows added, taken away or measured above the reader keep what the reader looks at where it
   * was (a log that reads earlier pages, or lets its oldest go). Off for a list a person sorts and
   * filters, which starts again from where its scroll is.
   */
  readonly keepPlace?: boolean;
  /**
   * The key of the row that holds the keyboard, drawn wherever it is scrolled to.
   */
  readonly kept: string | null;
  /**
   * Pixels between rows, the list's gap, counted in each row's height but the first's.
   */
  readonly gap?: number;
  /**
   * Called while the view is within START_REACH of the first row, to read earlier rows.
   */
  readonly onStart?: (() => void) | undefined;
}

/**
 * What the list draws, and the parts it hands to the page.
 */
export interface RowWindow {
  readonly places: RowPlaces;
  readonly span: RowSpan;
  /**
   * The rows to draw, in order: the span and the kept row.
   */
  readonly drawn: readonly number[];
  /**
   * The element as tall as every row.
   */
  readonly list: RefObject<HTMLDivElement | null>;
  /**
   * The element that scrolls, set by the caller when the list scrolls itself.
   */
  readonly scroller: RefObject<HTMLElement | null>;
  /**
   * A ref for each row drawn, which must carry `data-row-key`: it is measured while drawn.
   */
  readonly measure: (element: HTMLElement | null) => (() => void) | undefined;
  /**
   * Scrolls the least that brings row `index` into full view.
   */
  readonly show: (index: number) => void;
  /**
   * Scrolls to the list's end (`end`) or start.
   */
  readonly jump: (end: boolean) => void;
  /**
   * The index of the row with `key`, or undefined.
   */
  readonly indexOf: (key: string) => number | undefined;
}

/**
 * The nearest ancestor of `element` that scrolls up and down, else the page's scroller.
 */
export function scrollParentOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === "auto" || overflow === "scroll" || overflow === "overlay") return parent;
  }
  const page = document.scrollingElement;
  return page instanceof HTMLElement ? page : null;
}

/**
 * Where the list's top sits inside the scroller's content, in pixels: 0 when the list scrolls
 * itself, else measured from both boxes.
 */
function listOffset(list: HTMLElement, scroller: HTMLElement, own: boolean): number {
  if (own) return 0;
  return list.getBoundingClientRect().top - scroller.getBoundingClientRect().top +
    scroller.scrollTop;
}

/**
 * The view in the list's pixels: how far the scroller is scrolled past the list's top (negative
 * while the list starts below the view's top), and how tall the view is.
 */
interface View {
  readonly top: number;
  readonly height: number;
}

/**
 * The view of a list now, or null before both elements are on the page.
 */
function viewOf(
  list: HTMLElement | null,
  scroller: HTMLElement | null,
  own: boolean,
): View | null {
  if (list === null || scroller === null) return null;
  return {
    top: scroller.scrollTop - listOffset(list, scroller, own),
    height: scroller.clientHeight,
  };
}

/**
 * The heights measured for a list, kept by row key, and a version that moves when one changed.
 */
function useMeasured(): {
  readonly measured: Map<string, number>;
  readonly version: number;
  readonly measure: RowWindow["measure"];
} {
  const measured = useRef(new Map<string, number>()).current;
  const [version, setVersion] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((element: HTMLElement | null) => {
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    // One observer for every row; its answers come once a frame, before the frame is drawn.
    observer.current ??= new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const key = entry.target.getAttribute("data-row-key");
        const height = entry.borderBoxSize[0]?.blockSize ??
          entry.target.getBoundingClientRect().height;
        if (key === null || !(height > 0)) continue;
        if (Math.abs((measured.get(key) ?? -1) - height) < 0.5) continue;
        if (measured.size >= MAX_ROWS) measured.clear();
        measured.set(key, height);
        changed = true;
      }
      if (changed) setVersion((value) => value + 1);
    });
    const watching = observer.current;
    watching.observe(element);
    return () => watching.unobserve(element);
  }, [measured]);
  return { measured, version, measure };
}

/**
 * The index of a row by its key, among the first `count` rows: the map is made the first time a
 * key is asked for, so a new read of a long list that follows its end, asking none, makes none.
 */
function keyIndex<Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => string,
  count: number,
): (key: string) => number | undefined {
  let index: Map<string, number> | null = null;
  return (key) => {
    if (index === null) {
      index = new Map();
      for (let at = 0; at < count; at++) {
        const row = rows[at];
        if (row !== undefined) index.set(keyOf(row), at);
      }
    }
    return index.get(key);
  };
}

/**
 * Which rows of `options.rows` to draw for where the list is scrolled, kept current as it
 * scrolls, as rows are measured and as rows arrive.
 */
export function useRowWindow<Row>(options: RowWindowOptions<Row>): RowWindow {
  const { rows, keyOf, estimate, follow, own, kept, gap = 0 } = options;
  const list = useRef<HTMLDivElement | null>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const { measured, version, measure } = useMeasured();
  const places = useMemo(
    () => new RowPlaces(rowHeights(rows, keyOf, (row) => estimate(row) + gap, measured)),
    // The measured heights are read again whenever one changed.
    [rows, keyOf, estimate, gap, measured, version],
  );
  const indexOf = useMemo(() => keyIndex(rows, keyOf, places.count), [rows, keyOf, places.count]);
  const [view, setView] = useState<View | null>(null);
  const span = view === null ? firstSpan(places, follow) : rowSpan(places, view.top, view.height);
  const keptIndex = kept === null ? null : indexOf(kept) ?? null;
  const drawn = useMemo(
    () => drawnRows(span, keptIndex, places.count),
    [span.first, span.end, keptIndex, places.count],
  );
  const keyAt = useCallback((index: number) => {
    const row = rows[index];
    return row === undefined ? undefined : keyOf(row);
  }, [rows, keyOf]);
  const { followed, read } = useRowPlace({
    list,
    scroller,
    own,
    follow,
    places,
    keyAt,
    indexOf,
    span,
    setView,
    keepPlace: options.keepPlace === true,
    onStart: options.onStart,
  });
  const show = useCallback((index: number) => {
    const element = scroller.current;
    const view = viewOf(list.current, element, own);
    if (element === null || view === null) return;
    const offset = element.scrollTop - view.top;
    element.scrollTop = offset + topShowing(places, index, view.top, view.height);
    // Read at once, before any draw keeps the place the scroll just left.
    read();
  }, [places, own, read]);
  const jump = useCallback((end: boolean) => {
    const element = scroller.current;
    if (element === null) return;
    followed.current = end && follow;
    element.scrollTop = end ? element.scrollHeight : 0;
    read();
  }, [follow, followed, read]);
  return { places, span, drawn, list, scroller, measure, show, jump, indexOf };
}

/**
 * Where the reader was when last read: the rows they were looking at, and how far the scroller
 * was scrolled then.
 */
interface Place {
  readonly anchors: readonly RowAnchor[];
  readonly scrollTop: number;
}

/**
 * What useRowPlace reads.
 */
interface PlaceOptions {
  readonly list: RefObject<HTMLDivElement | null>;
  readonly scroller: RefObject<HTMLElement | null>;
  readonly own: boolean;
  readonly follow: boolean;
  readonly places: RowPlaces;
  readonly keyAt: (index: number) => string | undefined;
  readonly indexOf: (key: string) => number | undefined;
  readonly span: RowSpan;
  readonly setView: (view: View) => void;
  readonly keepPlace: boolean;
  readonly onStart: (() => void) | undefined;
}

/**
 * Follows the scroller: a scroll or a new size reads the view again and draws other rows when the
 * span changed; after each draw the list is kept at its end while followed, or its anchor row is
 * put back where it was. Answers whether the list follows its end, which `jump` sets, and the
 * read, which a scroll the list makes itself runs at once, so the place it left is not kept.
 */
function useRowPlace(
  options: PlaceOptions,
): { readonly followed: RefObject<boolean>; readonly read: () => void } {
  const followed = useRef(options.follow);
  const anchors = useRef<Place>({ anchors: [], scrollTop: 0 });
  const latest = useRef(options);
  latest.current = options;
  // Reads the view, notes the reader's place and draws again when other rows are in view.
  const read = useCallback(() => {
    const now = latest.current;
    const element = now.scroller.current;
    const view = viewOf(now.list.current, element, now.own);
    if (element === null || view === null) return;
    // A followed list stops following only when the reader scrolls up: rows that arrived below
    // before the list caught up do not count as the reader leaving the end.
    const stayed = followed.current && element.scrollTop >= anchors.current.scrollTop - 1;
    followed.current = now.follow &&
      (stayed || atEnd(element.scrollTop, element.clientHeight, element.scrollHeight));
    // The reader's place is the rows they were on when they last scrolled: while the scroller has
    // not moved, those rows stay the anchors. Noting the row now in the middle instead would swap
    // them for one that rows measured between the two are about to shift (#3279).
    const holds = placeHeld(
      now.places,
      anchors.current.anchors,
      element.scrollTop,
      anchors.current.scrollTop,
      now.indexOf,
    );
    if (!holds) {
      anchors.current = {
        anchors: anchorsOf(now.places, view.top, view.height, now.keyAt),
        scrollTop: element.scrollTop,
      };
    }
    if (view.top < START_REACH) now.onStart?.();
    if (!sameSpan(rowSpan(now.places, view.top, view.height), now.span)) now.setView(view);
  }, []);
  useLayoutEffect(() => {
    const list = latest.current.list.current;
    if (list === null) return undefined;
    const element = latest.current.own ? latest.current.scroller.current : scrollParentOf(list);
    if (element === null) return undefined;
    latest.current.scroller.current = element;
    element.addEventListener("scroll", read, { passive: true });
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    resized?.observe(element);
    return () => {
      element.removeEventListener("scroll", read);
      resized?.disconnect();
    };
  }, [read]);
  // After a draw, a list following its end is taken there at the start of the next frame,
  // before it is painted: the layout it reads is the one that frame makes anyway, so the draws
  // that new rows bring, many a second while writers work, never force one of their own and a
  // keystroke waiting behind them waits no longer (#1446). A reader scrolled up has the place
  // kept at once, in the draw, so nothing is painted out of place.
  const frame = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!(latest.current.follow && followed.current)) {
      keepPlace(latest.current, followed, anchors, read);
      return;
    }
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      keepPlace(latest.current, followed, anchors, read);
    });
  });
  useLayoutEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  return { followed, read };
}

/**
 * After a draw: keeps a followed list at its end, or, while the reader has not scrolled since
 * their place was noted, scrolls so an anchor row is where it was; then reads the view.
 */
function keepPlace(
  options: PlaceOptions,
  followed: RefObject<boolean>,
  place: RefObject<Place>,
  read: () => void,
): void {
  const element = options.scroller.current;
  const list = options.list.current;
  if (element === null || list === null) return;
  if (options.follow && followed.current) {
    if (element.scrollTop + element.clientHeight < element.scrollHeight) {
      element.scrollTop = element.scrollHeight;
    }
  } else if (options.keepPlace && Math.abs(element.scrollTop - place.current.scrollTop) < 0.5) {
    // Only rows that changed under a still view are made up for: a scroll the reader made since
    // the place was noted, not yet heard, is the reader's own and is never undone.
    const top = anchoredTop(options.places, place.current.anchors, options.indexOf);
    const offset = listOffset(list, element, options.own);
    if (top !== null && Math.abs(offset + top - element.scrollTop) >= 1) {
      element.scrollTop = Math.max(0, offset + top);
      // The correction is not the reader's scroll: the same rows stay their place.
      place.current = { anchors: place.current.anchors, scrollTop: element.scrollTop };
    }
  }
  read();
}
