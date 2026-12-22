/**
 * @module
 * The hooks that run the panels' row motion (rowMotion.ts, #1711) after each draw. A list that
 * keeps the reader's place in its own layout effect (VirtualRows) calls `useRowMotionStart` before
 * that effect and `useRowMotionEnd` after it, so where the list sat on screen is read before the
 * kept place moves it; any other list calls `useRowMotion` once.
 *
 * ```mermaid
 * flowchart LR
 *   DRAW["A draw"] --> START["Start: the list's content origin, when the data changed"]
 *   START --> END["End: the rows' places now"]
 *   END -->|"the data changed"| PLAY["planRowMotion, playRowMotion"]
 *   END --> KEEP["The places kept for the next change"]
 * ```
 */
import { type RefObject, useLayoutEffect, useMemo, useRef } from "react";
import { motionPolicy } from "@notorious/ui/motion";
import {
  contentOrigin,
  type GhostRow,
  type MotionList,
  planRowMotion,
  playRowMotion,
  type RowKeyAttribute,
  type RowPlace,
  rowPlaces,
  topsOf,
} from "./rowMotion.ts";

/**
 * What the hooks keep between draws: the list, its data, the rows drawn at the last draw, and
 * where the list's content sat when this draw began.
 */
export interface RowMotionMemory {
  list: MotionList | null;
  data: unknown;
  has: ((key: string) => boolean) | null;
  places: ReadonlyMap<string, RowPlace>;
  origin: number | null;
  /**
   * How far the list is scrolled, read at the start of the draw, and the way to read it again; null
   * when the list gives no reading.
   */
  scroll: number | null;
  scrolled: (() => number) | null;
  /**
   * Where the list's content sat on screen, and how far it was scrolled, when the last draw ended.
   */
  rest: { readonly origin: number; readonly scroll: number } | null;
}

/**
 * A new, empty memory.
 */
export function rowMotionMemory(): RowMotionMemory {
  return {
    list: null,
    data: undefined,
    has: null,
    places: new Map(),
    origin: null,
    scroll: null,
    scrolled: null,
    rest: null,
  };
}

/**
 * A scroll reading as a number: finite, or null.
 */
function scrollOf(scrolled: (() => number) | undefined): number | null {
  if (scrolled === undefined) return null;
  const value = scrolled();
  return Number.isFinite(value) ? value : null;
}

/**
 * Reads, at the start of a draw that changed `data` and only then (a draw of the same data, a scroll
 * or a measure, reads nothing here), where the list's content sat on screen, and with `scrolled` how
 * far the list is scrolled, so a line that came or went above the list in the draw is told from a
 * scroll that kept the reader's place (`shiftKept`).
 */
export function startRowMotion(
  memory: RowMotionMemory,
  data: unknown,
  scrolled?: () => number,
): void {
  const list = memory.list;
  const changed = list !== null && data !== memory.data;
  memory.origin = list !== null && changed ? contentOrigin(list) : null;
  memory.scroll = changed ? scrollOf(scrolled) : null;
  memory.scrolled = scrolled ?? null;
  memory.data = data;
}

/**
 * How far the rows that stay moved on screen within a draw because the list scrolled to keep the
 * reader's place: the list's origin before the scroll less after it. A line that came or went above
 * the list in the same draw moved the list too, and the scroll that followed only undid it: that
 * part is taken out, so rows that stayed where the reader saw them do not glide. The part is the
 * origin's move since the last draw ended, less the reader's own scroll in between. Taken out only
 * when the draw scrolled, and when the list gives its scroll.
 */
export function shiftKept(
  memory: RowMotionMemory,
  origin: number,
  now: number,
): number {
  // A position that is not a number is no reading: the rows are not moved by it.
  if (!Number.isFinite(origin) || !Number.isFinite(now)) return 0;
  const kept = origin - now;
  const rest = memory.rest;
  if (kept === 0 || rest === null || memory.scroll === null) return kept;
  const layout = origin - rest.origin + (memory.scroll - rest.scroll);
  return kept - layout;
}

/**
 * At the end of a draw: when the data changed since the last, plays the change on the rows of
 * `list` (none under reduced motion); then keeps the rows' places for the next change.
 */
export function endRowMotion(
  memory: RowMotionMemory,
  list: MotionList | null,
  has: (key: string) => boolean,
  attribute: RowKeyAttribute,
  reduced: boolean = motionPolicy.reduced(),
): void {
  const places = list === null ? null : rowPlaces(list, attribute);
  // Where the list sits now, read once, before any animation starts so it flushes no style: it is both
  // how far the content moved within this draw and where the draw left it for the next.
  const now = list === null ? Number.NaN : contentOrigin(list);
  const rest = restOf(memory, now);
  const before = memory.has;
  if (list !== null && places !== null && before !== null && before !== has) {
    // How far the list's content moved on screen within this draw: a place kept by scrolling.
    const shift = memory.origin === null || memory.list !== list
      ? 0
      : shiftKept(memory, memory.origin, now);
    const plan = planRowMotion({
      before: memory.list === list ? topsOf(memory.places, shift) : new Map(),
      after: topsOf(places),
      wasInData: before,
      isInData: has,
    });
    const put = (copy: GhostRow) => putInto(list, copy);
    playRowMotion(plan, { before: memory.places, after: places, attribute, put }, reduced);
  }
  memory.list = list;
  memory.has = has;
  memory.places = places ?? new Map();
  memory.origin = null;
  memory.rest = rest;
  memory.scroll = null;
}

/**
 * Where the list's content sits (`origin`) and how far it is scrolled as a draw ends, or null when
 * either is not a number or the list gives no scroll.
 */
function restOf(memory: RowMotionMemory, origin: number): RowMotionMemory["rest"] {
  const scroll = scrollOf(memory.scrolled ?? undefined);
  return Number.isFinite(origin) && scroll !== null ? { origin, scroll } : null;
}

/**
 * Appends a leaving row's copy to `list` when both are page nodes; false otherwise.
 */
function putInto(list: MotionList, copy: GhostRow): boolean {
  if (typeof Node === "undefined" || !(list instanceof Node) || !(copy instanceof Node)) {
    return false;
  }
  list.appendChild(copy);
  return true;
}

/**
 * The first half of a list's row motion, called before the list keeps the reader's place: reads
 * where the list sat when `data` changed.
 */
export function useRowMotionStart(
  data: unknown,
  scrolled?: () => number,
): RefObject<RowMotionMemory> {
  const memory = useRef<RowMotionMemory>(rowMotionMemory());
  useLayoutEffect(() => startRowMotion(memory.current, data, scrolled));
  return memory;
}

/**
 * The second half, called after the list keeps the reader's place: plays the change and keeps
 * the rows' places. `has` answers whether a key is in the data, and changes only when it does.
 */
export function useRowMotionEnd(
  memory: RefObject<RowMotionMemory>,
  list: RefObject<HTMLElement | null>,
  has: (key: string) => boolean,
  attribute: RowKeyAttribute,
): void {
  useLayoutEffect(() => endRowMotion(memory.current, list.current, has, attribute));
}

/**
 * A key lookup made the first time it is asked, so a draw that asks nothing builds nothing.
 */
export function lazyMembership<Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => string,
): (key: string) => boolean {
  let keys: Set<string> | null = null;
  return (key) => {
    keys ??= new Set(rows.map(keyOf));
    return keys.has(key);
  };
}

/**
 * Row motion for a list that keeps no place of its own: rows new to `rows` fade in, rows gone
 * from it fade out, and rows that stay glide, each row found by its key in `attribute`. Keep
 * `keyOf` the same across draws.
 */
export function useRowMotion<Row>(
  list: RefObject<HTMLElement | null>,
  rows: readonly Row[],
  keyOf: (row: Row) => string,
  attribute: RowKeyAttribute,
): void {
  const memory = useRowMotionStart(rows);
  const has = useMemo(() => lazyMembership(rows, keyOf), [rows, keyOf]);
  useRowMotionEnd(memory, list, has, attribute);
}
