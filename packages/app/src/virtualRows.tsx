/**
 * @module
 * A long list that draws only its rows on screen (#1446, ADR-0032), for the board's panels: the
 * Activity log, the Thread view's messages and the Comments panel. It is a `list` whose items
 * carry their place in the whole list (`aria-posinset` of `aria-setsize`), so a screen reader
 * reads "12 of 10,000" whatever is drawn, in the list's order. The row that holds the keyboard is
 * drawn wherever it is scrolled to, so scrolling never takes focus away; Up and Down move from row
 * to row, Home and End to the ends, scrolling a row not drawn yet into view first. A list whose
 * newest row is last says each newest row in a polite live region, once, never the rows that
 * scrolling draws. Rows new to the list fade in, rows taken from it fade out and rows that stay
 * glide (rowMotion.ts, #1711), judged by the rows given, never by the rows a scroll draws.
 *
 * ```mermaid
 * flowchart LR
 *   ROWS["rows"] --> WINDOW["useRowWindow: the rows drawn"]
 *   FOCUS["The row with the keyboard"] --> WINDOW
 *   WINDOW --> ITEMS["listitems at their places"]
 *   ITEMS --> OBSERVE["measured as drawn"] --> WINDOW
 *   KEYS["Up, Down, Home, End"] -->|"scroll, then focus"| FOCUS
 *   NEWEST["A new last row"] --> LIVE["role=status: its words"]
 * ```
 */
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type RowWindow, useRowWindow } from "./rowWindowHook.ts";
import { steppedIndex } from "./rowWindow.ts";
import { CELL_CONTROLS, type Landing, landingCell, landingFor } from "./rowCells.ts";
import { useRowMotionEnd, useRowMotionStart } from "./rowMotionHook.ts";

/**
 * What a windowed list draws.
 */
export interface VirtualRowsProps<Row> {
  readonly rows: readonly Row[];
  /**
   * A row's key: the same for the same row across draws, unique in the list. Keep the function
   * the same across draws (a module function or `useCallback`).
   */
  readonly keyOf: (row: Row) => string;
  /**
   * A row's height before it was measured, in pixels. Keep the function the same across draws.
   */
  readonly estimate: (row: Row) => number;
  /**
   * Draws one row.
   */
  readonly render: (row: Row) => ReactNode;
  /**
   * The list's name.
   */
  readonly label: string;
  /**
   * The newest row is last: the list opens at its end and stays there while the reader is.
   */
  readonly follow?: boolean;
  /**
   * The list scrolls itself; otherwise the panel around it does.
   */
  readonly own?: boolean;
  /**
   * Pixels between rows.
   */
  readonly gap?: number;
  /**
   * Rows added, taken away or measured above the reader keep what the reader looks at where it
   * was; off for a list a person sorts and filters.
   */
  readonly keepPlace?: boolean;
  /**
   * The list scrolls itself and takes the keyboard to scroll it (Tab stops on it; a comment
   * card's messages, #1113).
   */
  readonly scrollable?: boolean;
  /**
   * The words a new last row is said with, or null to say nothing; no live region without it.
   */
  readonly announce?: (row: Row) => string | null;
  /**
   * The list is being written to now (a reply streaming into it): it says `aria-busy`, so a screen
   * reader waits for the whole row instead of reading each word. No per-word announcement is made
   * either way.
   */
  readonly busy?: boolean;
  /**
   * Called while the view is near the first row, to read earlier rows.
   */
  readonly onStart?: (() => void) | undefined;
  /**
   * The name of the list in `data-virtual-rows`, for the checks.
   */
  readonly name: string;
  /**
   * Classes for the outer element (the scroller when `own`).
   */
  readonly className?: string;
  /**
   * A selector for the cells of a row when a row holds several (a grid's cards): Left and Right
   * then step across them, Up and Down keep the column and Home and End go to the first and last
   * cell (`rowCells.ts`). Absent, a row is one stop and Up and Down move a row.
   */
  readonly cell?: string;
}

/**
 * The selector of what in a row takes the keyboard when a key moves to it: its first control.
 */
const CONTROLS = CELL_CONTROLS;

/**
 * The row the keyboard is wanted on once it is drawn, and the cell in it, or null for its first
 * control.
 */
interface Wanted {
  readonly key: string;
  readonly cell: number | "last" | null;
}

/**
 * Where a key takes the keyboard in a list of plain rows: a row up or down, or an end.
 */
function plainLanding(at: number, key: string, count: number): Landing | null {
  const to = steppedIndex(at, key, count);
  return to === null ? null : { row: to, cell: null };
}

/**
 * The place of the cell `target` is in, among the cells of its row, or null when it is in none.
 */
function cellsAt(
  target: EventTarget | null,
  selector: string,
): { readonly at: number; readonly count: number } | null {
  if (!(target instanceof Element)) return null;
  const mine = target.closest(selector);
  const cells = [...(target.closest("[data-row-key]")?.querySelectorAll(selector) ?? [])];
  const at = mine === null ? -1 : cells.indexOf(mine);
  return at < 0 ? null : { at, count: cells.length };
}

/**
 * Gives the keyboard to cell `cell` of `item`'s row, the last cell where the column is past the end
 * of a short row: the cell's first control, else the cell itself.
 */
function focusCell(item: HTMLElement, selector: string, cell: number | "last" | null): void {
  const cells = [...item.querySelectorAll<HTMLElement>(selector)];
  const at = landingCell(cell ?? 0, cells.length);
  const target = at === null ? undefined : cells[at];
  if (target === undefined) return;
  const control = target.matches(CONTROLS) ? target : target.querySelector<HTMLElement>(CONTROLS);
  (control ?? target).focus({ preventScroll: false });
}

/**
 * The key of the row an element is in, or null outside every row.
 */
function rowKeyOf(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  return target.closest("[data-row-key]")?.getAttribute("data-row-key") ?? null;
}

/**
 * Whether keys go to text the person is writing, so Up and Down move the caret and not the row.
 */
function writing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select") !== null);
}

/**
 * A long list drawing only its rows on screen.
 */
export function VirtualRows<Row>(props: VirtualRowsProps<Row>): ReactNode {
  const { rows, keyOf } = props;
  const [focused, setFocused] = useState<string | null>(null);
  const [wanted, setWanted] = useState<Wanted | null>(null);
  // Read before the window keeps the reader's place, so that scroll is not taken for a move. How far the
  // list is scrolled is read through the window's scroller, which exists once the window is made.
  const scrollReading = useRef<(() => number) | null>(null);
  const scrolled = useCallback(() => scrollReading.current?.() ?? Number.NaN, []);
  const motion = useRowMotionStart(rows, scrolled);
  const rowWindow = useRowWindow({
    rows,
    keyOf,
    estimate: props.estimate,
    follow: props.follow === true,
    own: props.own === true,
    kept: focused,
    gap: props.gap ?? 0,
    keepPlace: props.keepPlace === true,
    onStart: props.onStart,
  });
  const { indexOf } = rowWindow;
  scrollReading.current = () => rowWindow.scroller.current?.scrollTop ?? Number.NaN;
  const has = useMemo(() => (key: string) => indexOf(key) !== undefined, [indexOf]);
  useRowMotionEnd(motion, rowWindow.list, has, "data-row-key");
  useWantedFocus(rowWindow, wanted, props.cell, () => setWanted(null));
  useLostFocus(rowWindow, focused, () => setFocused(null));
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.shiftKey || writing(event.target)) return;
    const key = rowKeyOf(event.target);
    const at = key === null ? undefined : rowWindow.indexOf(key);
    if (at === undefined) return;
    const cells = props.cell === undefined ? null : cellsAt(event.target, props.cell);
    const landing = cells === null ? plainLanding(at, event.key, rows.length) : landingFor(
      event.key,
      at,
      rows.length,
      cells,
      getComputedStyle(event.currentTarget).direction === "rtl",
    );
    const row = landing === null ? undefined : rows[landing.row];
    if (landing === null || row === undefined) return;
    event.preventDefault();
    if (cells !== null && landing.row === at && event.target instanceof Element) {
      // Within the row: its cells are all drawn, so the keyboard goes straight to the cell.
      const item = event.target.closest("[data-row-key]");
      if (item instanceof HTMLElement && props.cell !== undefined) {
        focusCell(item, props.cell, landing.cell);
      }
      return;
    }
    rowWindow.show(landing.row);
    // Drawn at once where it is, then given the keyboard once it is on the page.
    setFocused(keyOf(row));
    setWanted({ key: keyOf(row), cell: landing.cell });
  };
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const key = rowKeyOf(event.target);
    if (key !== null && key !== focused) setFocused(key);
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    // The keyboard left the list: the row it was on is drawn only while in view again.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setFocused(null);
  };
  return (
    <div
      ref={(element) => {
        if (props.own === true) rowWindow.scroller.current = element;
      }}
      className={props.className}
      {...(props.own === true && props.scrollable === true ? { tabIndex: 0 } : {})}
      data-virtual-rows={props.name}
      data-rows={rows.length}
      data-drawn={rowWindow.drawn.length}
    >
      {props.announce === undefined ? null : <NewestSaid {...props} announce={props.announce} />}
      <div
        ref={rowWindow.list}
        role="list"
        aria-label={props.label}
        // Rows drawn by scrolling are not news, even inside a live region such as a thread's log.
        aria-live="off"
        aria-busy={props.busy === true ? true : undefined}
        tabIndex={-1}
        className="relative outline-none"
        // The list keeps the reader's place itself; the browser's own scroll anchoring would
        // move it a second time.
        style={{ height: rowWindow.places.height, overflowAnchor: "none" }}
        onKeyDown={step}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        {rowWindow.drawn.map((index) => (
          <Item key={keyAt(rows, keyOf, index)} {...props} rowWindow={rowWindow} index={index} />
        ))}
      </div>
    </div>
  );
}

/**
 * The key of row `index`, or a placeholder for one that is not there.
 */
function keyAt<Row>(rows: readonly Row[], keyOf: (row: Row) => string, index: number): string {
  const row = rows[index];
  return row === undefined ? `missing-${index}` : keyOf(row);
}

/**
 * One row at its place, measured while drawn.
 */
function Item<Row>(
  props: VirtualRowsProps<Row> & { readonly rowWindow: RowWindow; readonly index: number },
): ReactNode {
  const row = props.rows[props.index];
  if (row === undefined) return null;
  const key = props.keyOf(row);
  return (
    <div
      ref={props.rowWindow.measure}
      role="listitem"
      aria-setsize={props.rows.length}
      aria-posinset={props.index + 1}
      tabIndex={-1}
      data-row-key={key}
      className="absolute inset-x-0 outline-none nui-focus-inside"
      // The gap sits above every row but the first, so nothing trails the last.
      style={{
        top: props.rowWindow.places.top(props.index),
        paddingTop: props.index === 0 ? 0 : props.gap ?? 0,
      }}
    >
      {props.render(row)}
    </div>
  );
}

/**
 * Gives the keyboard to the row a key moved to, once it is drawn: its first control, else the
 * row itself.
 */
function useWantedFocus(
  rowWindow: RowWindow,
  wanted: Wanted | null,
  cell: string | undefined,
  done: () => void,
): void {
  useLayoutEffect(() => {
    if (wanted === null) return;
    const item = rowWindow.list.current?.querySelector<HTMLElement>(
      `[data-row-key="${CSS.escape(wanted.key)}"]`,
    );
    if (item === null || item === undefined) return;
    if (cell !== undefined && wanted.cell !== null) focusCell(item, cell, wanted.cell);
    else (item.querySelector<HTMLElement>(CONTROLS) ?? item).focus({ preventScroll: true });
    done();
  });
}

/**
 * Gives the keyboard to the list when the row that held it left the list (its row was taken
 * away), so it never falls to the page's body.
 */
function useLostFocus(rowWindow: RowWindow, focused: string | null, lost: () => void): void {
  useLayoutEffect(() => {
    if (focused === null || rowWindow.indexOf(focused) !== undefined) return;
    const list = rowWindow.list.current;
    const active = document.activeElement;
    if (list !== null && (active === null || active === document.body || !active.isConnected)) {
      list.focus({ preventScroll: true });
    }
    lost();
  });
}

/**
 * The polite live region that says each new last row once.
 */
function NewestSaid<Row>(
  props: VirtualRowsProps<Row> & { readonly announce: (row: Row) => string | null },
): ReactNode {
  const { rows, keyOf, announce } = props;
  const newest = rows[rows.length - 1];
  const newestKey = newest === undefined ? null : keyOf(newest);
  const seen = useRef<string | null | undefined>(undefined);
  const [said, setSaid] = useState("");
  useEffect(() => {
    // The rows the list opened with are not news; each new last row after them is.
    if (seen.current !== undefined && newest !== undefined && newestKey !== seen.current) {
      setSaid(announce(newest) ?? "");
    }
    seen.current = newestKey;
  }, [newestKey]);
  return (
    <div role="status" aria-live="polite" className="sr-only" data-virtual-said="">
      {said}
    </div>
  );
}
