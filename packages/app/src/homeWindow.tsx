/**
 * @module
 * Home's boards drawn only where they are on screen (#2826, design specification 4.11): a vault of
 * a thousand boards builds a card for every one in its first frame, which the browser then styles,
 * lays out and paints for 450 to 1,283 ms an open, so Home's first paint reads 330 ms against its
 * 100 ms budget (`app.first-paint.home`). The grid is cut into rows of as many cards as fit its
 * width, and `VirtualRows` draws the rows in view and a few round them, each row measured as drawn,
 * the rest held by the space they take, so the list keeps its whole height, a scrollbar of the
 * right size and no jump. The columns follow the grid's own width, in the same steps as before.
 *
 * ```mermaid
 * flowchart LR
 *   WIDTH["The grid's width"] --> COLUMNS["columnsFor"]
 *   BOARDS["The boards"] --> ROWS["rowsOf: a row of that many cards"]
 *   COLUMNS --> ROWS
 *   ROWS --> WINDOW["VirtualRows: the rows in view"]
 *   WINDOW --> CARDS["a bounded number of cards"]
 * ```
 */
import { type ReactNode, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { VirtualRows } from "./virtualRows.tsx";

/**
 * The grid's width, in rem, from which it has three columns: 52rem as before.
 */
export const THREE_COLUMNS_REM = 52;

/**
 * The grid's width, in rem, from which it has four columns: 70rem as before.
 */
export const FOUR_COLUMNS_REM = 70;

/**
 * The columns a grid of `width` pixels has when a rem is `rem` pixels: two, three from 52rem and
 * four from 70rem. A width or a rem that is not a positive number gives three, the middle step,
 * which a grid not measured yet is drawn with.
 */
export function columnsFor(width: number, rem: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(rem) || width <= 0 || rem <= 0) return 3;
  if (width >= FOUR_COLUMNS_REM * rem) return 4;
  return width >= THREE_COLUMNS_REM * rem ? 3 : 2;
}

/**
 * `items` cut into rows of `columns`, the last row holding what is left. A column count that is not
 * a whole number of at least one is read as one.
 */
export function rowsOf<Item>(items: readonly Item[], columns: number): Item[][] {
  const across = Number.isFinite(columns) && columns >= 1 ? Math.floor(columns) : 1;
  const rows: Item[][] = [];
  for (let from = 0; from < items.length; from += across) {
    rows.push(items.slice(from, from + across));
  }
  return rows;
}

/**
 * How much of a card is not its picture, in pixels: the caption under it. A row is placed by this
 * and the picture's height until the row is drawn and measured, so it only keeps the page's height
 * near what it will be.
 */
const CAPTION_GUESS = 72;

/**
 * The gap under a row, in pixels, as a guess for rows not yet drawn (`space-6`).
 */
const ROW_GAP_GUESS = 24;

/**
 * The height of a card's picture over its width, the 16 to 10 of a board's preview.
 */
const PICTURE_RATIO = 10 / 16;

/**
 * A row's height before it is measured, in pixels, for a grid `width` wide with `columns` columns.
 */
export function rowGuess(width: number, columns: number): number {
  const across = Number.isFinite(columns) ? Math.max(1, columns) : 1;
  const room = Number.isFinite(width) ? Math.max(0, width - (across - 1) * ROW_GAP_GUESS) : 0;
  const card = room / across;
  return Math.round(card * PICTURE_RATIO + CAPTION_GUESS + ROW_GAP_GUESS);
}

/**
 * The size of a rem on this page, in pixels.
 */
function remPixels(): number {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : 16;
}

/**
 * The width of the element, measured before the first paint and again whenever it changes, or 0
 * while it is not measured (a page drawn on a server, a test).
 */
function useWidth(frame: { readonly current: HTMLElement | null }): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null) return undefined;
    setWidth(element.getBoundingClientRect().width);
    if (typeof ResizeObserver !== "function") return undefined;
    const watch = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect.width;
      if (box !== undefined && Number.isFinite(box)) setWidth(box);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [frame]);
  return width;
}

/**
 * What a windowed grid draws.
 */
export interface WindowedGridProps<Entry> {
  readonly entries: readonly Entry[];
  /**
   * An entry's key, unique in the grid.
   */
  readonly keyOf: (entry: Entry) => string;
  /**
   * Draws one entry's card.
   */
  readonly card: (entry: Entry) => ReactNode;
  /**
   * The grid's name for a screen reader.
   */
  readonly label: string;
}

/**
 * The cards of a row, as the keyboard steps across them: each stands for a board, and one leaving
 * (held and inert while it fades out) is not a stop.
 */
const CARDS = "[data-entry]:not([inert])";

/**
 * A grid of cards that draws only the rows in view and a few round them.
 */
export function WindowedGrid<Entry>(props: WindowedGridProps<Entry>): ReactNode {
  const { entries, keyOf, card } = props;
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const columns = columnsFor(width, typeof document === "undefined" ? 16 : remPixels());
  const rows = useMemo(() => rowsOf(entries, columns), [entries, columns]);
  const rowKey = useCallback(
    (row: readonly Entry[]) => {
      const first = row[0];
      return `${columns}:${first === undefined ? "none" : keyOf(first)}`;
    },
    [columns, keyOf],
  );
  const estimate = useCallback(() => rowGuess(width, columns), [width, columns]);
  return (
    <div ref={frame}>
      <VirtualRows
        name="home-boards"
        rows={rows}
        keyOf={rowKey}
        estimate={estimate}
        label={props.label}
        keepPlace
        cell={CARDS}
        render={(row) => (
          <div
            className="grid pb-[var(--space-6)]"
            style={{
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              columnGap: "var(--space-6)",
            }}
          >
            {row.map((entry) => card(entry))}
          </div>
        )}
      />
    </div>
  );
}
