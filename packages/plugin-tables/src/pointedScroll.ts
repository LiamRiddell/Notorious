/**
 * @module
 * How a pointed table's rows scroll (#1670, #1668): the card shows a span of its dataset's rows
 * (`WindowedRows.first`), and the keyboard and the wheel move it. A step past the last row shown
 * moves the span by one row, a step to the top or the bottom jumps to the first or last rows, and
 * the wheel over a table whose cell is held moves it by the lines it turned; the span only ever
 * moves inside the rows the view keeps. The windows the span falls in are the scroller's.
 */
import type { CellStep } from "@notorious/model/blocks";
import type { WindowedRows } from "@notorious/app/plugin";

/**
 * The part of a pointed table's rows that scrolling reads and moves.
 */
export type PointedScroll = Pick<
  WindowedRows,
  "state" | "first" | "total" | "visible" | "scrollTo"
>;

/**
 * What the scroll reads of a wheel event.
 */
export type WheelTurn = Pick<
  WheelEvent,
  "ctrlKey" | "deltaMode" | "deltaY" | "clientX" | "clientY"
>;

/**
 * About how many pixels of a wheel's turn make one row, as a notch of a mouse wheel is about three.
 */
const WHEEL_PIXELS_PER_ROW = 40;

/**
 * The most rows one wheel event moves, so a flick never jumps a table of 50,000 rows to its end.
 */
const MAX_WHEEL_ROWS = 20;

/**
 * Scrolls `rows` for `step` taken from row `row`: past the last row shown the span moves down a
 * row, past the first it moves up one, and a step to the top or bottom of the table jumps there.
 * True when the span moved, so the cell steps within the rows now shown.
 */
export function scrollRowsFor(rows: PointedScroll, row: string, step: CellStep): boolean {
  if (rows.state.status !== "ready") return false;
  const shown = rows.state.window.rows;
  const at = shown.findIndex((each) => each.id === row);
  const first = rows.first;
  const more = first + shown.length < rows.total;
  if (step === "down" && at === shown.length - 1 && more) return moved(rows, first + 1);
  if ((step === "bottom" || step === "last") && more) return moved(rows, rows.total);
  if (step === "up" && at === 0 && first > 0) return moved(rows, first - 1);
  if ((step === "top" || step === "first") && first > 0) return moved(rows, 0);
  return false;
}

/**
 * Moves the span to row `first`; true when it moved.
 */
function moved(rows: PointedScroll, first: number): boolean {
  const before = rows.first;
  rows.scrollTo(first);
  return rows.first !== before;
}

/**
 * How many rows the wheel event moves table `id`'s span: positive down, negative up, and none for
 * a pinch, a turn outside the table, a table with no more rows than it shows, or one already at
 * the end it turns toward, which the board's own wheel then pans. `id` names the table's card.
 */
export function wheelRows(event: WheelTurn, id: string, rows: PointedScroll): number {
  if (event.ctrlKey || rows.total <= rows.visible || !Number.isFinite(event.deltaY)) return 0;
  // The card's frame is found by its attribute, never by a selector built from the id.
  const frames = globalThis.document?.querySelectorAll("[data-table-frame]") ?? [];
  const frame = [...frames].find((each) => each.getAttribute("data-table-frame") === id);
  const box = frame?.getBoundingClientRect();
  if (box === undefined) return 0;
  const inside = event.clientX >= box.left && event.clientX <= box.right &&
    event.clientY >= box.top && event.clientY <= box.bottom;
  const turned = event.deltaMode === 1 ? event.deltaY : event.deltaY / WHEEL_PIXELS_PER_ROW;
  const step = Math.sign(turned) *
    Math.min(MAX_WHEEL_ROWS, Math.max(1, Math.round(Math.abs(turned))));
  const room = turned > 0 ? rows.total - rows.visible - rows.first : rows.first;
  return inside && room > 0 ? step : 0;
}
