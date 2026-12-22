/**
 * @module
 * A table that points at its dataset document (#1670, ADR-0434 §13, ADR-0438): its rows are not on
 * the board, so its card draws the skeleton of its rows in the stored box until the board's
 * pointed content has the first window of them, then those rows through the same grid an inline
 * table draws, with the columns of its view on the board. The skeleton and the rows are the same
 * box, so nothing moves when they swap, and a load that failed is the Unreadable card.
 */
import { type ReactNode, useContext, useEffect, useSyncExternalStore } from "react";
import {
  PointedBody,
  PointedContentContext,
  type SceneBlock,
  type WindowedRows,
} from "@notorious/app/plugin";
import type { ContentQueryColumn } from "@notorious/plugins";
import {
  TABLE_CHOICE_COLORS,
  TABLE_COLUMN_TYPES,
  type TableColumn,
  type TableData,
  type TableRow,
} from "@notorious/protocol";
import { TABLE_HEADER_HEIGHT, TABLE_ROW_HEIGHT } from "@notorious/model/blocks";
import { check, oneOf } from "@notorious/validation";
import { Skeleton } from "@notorious/ui/react";
import { CellLayer } from "./tableCellLayer.tsx";

/**
 * The height of one row the skeleton draws, in board units, as the grid draws a row.
 */
export const POINTED_ROW_HEIGHT = 32;

/**
 * The most rows a skeleton draws, however tall the table.
 */
const MAX_SKELETON_ROWS = 50;

/**
 * How many rows the skeleton of a box `height` high draws: as many as fit, at least one.
 */
export function skeletonRows(height: number): number {
  if (!Number.isFinite(height) || height <= 0) return 1;
  return Math.max(1, Math.min(MAX_SKELETON_ROWS, Math.floor(height / POINTED_ROW_HEIGHT)));
}

/**
 * An order key for the row at `index` of a window, base 62 and padded so keys sort as the window
 * does.
 */
function orderKey(index: number): string {
  return `w${index.toString(36).padStart(6, "0")}`;
}

/**
 * The columns made of each list a window carried, so a patch that changes a cell (which keeps the
 * window's list) gives the grid the same columns it drew: a row of the grid is drawn again when its
 * columns are not the ones it drew, so columns made afresh on each keystroke redrew every row.
 */
const COLUMNS_MADE = new WeakMap<readonly ContentQueryColumn[], readonly TableColumn[]>();

/**
 * The columns a window carries as the grid draws them, in the window's order (the dataset's):
 * a type the kit does not know reads as text, a color it does not draw is left out. The same
 * columns for the same list.
 */
export function windowColumns(columns: readonly ContentQueryColumn[]): readonly TableColumn[] {
  const known = COLUMNS_MADE.get(columns);
  if (known !== undefined) return known;
  const made = madeColumns(columns);
  COLUMNS_MADE.set(columns, made);
  return made;
}

/**
 * The columns of a window's list, worked out afresh.
 */
function madeColumns(columns: readonly ContentQueryColumn[]): readonly TableColumn[] {
  const type = oneOf(TABLE_COLUMN_TYPES);
  const color = oneOf(TABLE_CHOICE_COLORS);
  return columns.map((column, index): TableColumn => {
    const read = check(type, column.type);
    return {
      id: column.id,
      name: column.name,
      type: read.ok ? read.value : "text",
      order: orderKey(index),
      ...(column.width === null ? {} : { width: column.width }),
      ...(column.choices === undefined ? {} : {
        choices: column.choices.map((choice) => {
          const tint = check(color, choice.color);
          return { id: choice.id, name: choice.name, ...(tint.ok ? { color: tint.value } : {}) };
        }),
      }),
    };
  });
}

/**
 * The tables made of a window's state, so the card, the cell layer and the cells' editor read one
 * table for one state and a keystroke does not make it again.
 */
const MADE = new WeakMap<object, { readonly held: readonly TableColumn[]; table: TableData }>();

/**
 * The table a window draws as: the window's columns (the dataset's own, ADR-0477) or, when it
 * carries none, the ones the block holds, and the window's rows in its order, each value as the
 * text its column shows (none for an empty cell). The same table for the same state.
 */
export function windowTable(held: readonly TableColumn[], rows: WindowedRows): TableData {
  const state = rows.state;
  const known = MADE.get(state);
  if (known !== undefined && known.held === held) return known.table;
  const table = madeTable(held, rows);
  MADE.set(state, { held, table });
  return table;
}

/**
 * The table of a window's state, worked out afresh.
 */
function madeTable(held: readonly TableColumn[], rows: WindowedRows): TableData {
  const state = rows.state;
  if (state.status !== "ready") return { columns: held, rows: [] };
  const { fields } = state.window;
  const columns = state.window.columns === undefined ? held : windowColumns(state.window.columns);
  const read: TableRow[] = state.window.rows.map((row, index) => {
    const cells: Record<string, string> = {};
    fields.forEach((field, at) => {
      const value = row.values[at];
      if (value !== null && value !== undefined) cells[field] = String(value);
    });
    return { id: row.id, order: orderKey(index), cells };
  });
  return { columns, rows: read };
}

/**
 * The rows of a window, drawn by `grid` and drawn again on each patch.
 */
function WindowRows(props: {
  readonly columns: readonly TableColumn[];
  readonly rows: WindowedRows;
  readonly width: number;
  readonly height: number;
  readonly grid: (table: TableData) => ReactNode;
}): ReactNode {
  const { rows } = props;
  useSyncExternalStore(
    (listener) => rows.onChange(listener),
    () => rows.state,
    () => rows.state,
  );
  const shown = shownRows(props.height);
  // The window holds as many rows as the box shows: one that is not the same asks for the rows.
  useEffect(() => rows.show(shown), [rows, shown]);
  const table = windowTable(props.columns, rows);
  // Rows of the span whose window has not arrived keep their place as a skeleton, so a scroll
  // never changes the box (#1670).
  const missing = Math.min(shown, rows.total - rows.first) - table.rows.length;
  return (
    <>
      {props.grid(table)}
      {missing > 0 && rows.state.status === "ready"
        ? (
          <Skeleton
            shape="rows"
            width={props.width}
            height={missing * POINTED_ROW_HEIGHT}
            count={missing}
            rowHeight={POINTED_ROW_HEIGHT}
          />
        )
        : null}
    </>
  );
}

/**
 * How many rows a body `height` board units high shows under its header row: at least one.
 */
export function shownRows(height: number): number {
  if (!Number.isFinite(height) || height <= 0) return 1;
  return Math.max(1, Math.floor((height - TABLE_HEADER_HEIGHT) / TABLE_ROW_HEIGHT));
}

/**
 * The body of a pointed table under its title bar, `height` board units high: the skeleton of
 * its rows, then its rows drawn by `grid`.
 */
export function PointedTableRows(props: {
  readonly block: SceneBlock;
  readonly height: number;
  readonly grid: (table: TableData) => ReactNode;
}): ReactNode {
  const content = useContext(PointedContentContext);
  const columns = props.block.table?.columns ?? [];
  const count = skeletonRows(props.height);
  const box = { ...props.block, h: Math.max(0, props.height) };
  // Outside a board there is no holder: the rows stay a skeleton, never a spinner.
  if (content === null) {
    return <Skeleton shape="rows" width={box.w} height={box.h} count={count} />;
  }
  return (
    <PointedBody
      block={box}
      content={content}
      summary={{ shape: "rows", count, rowHeight: POINTED_ROW_HEIGHT }}
      render={(rows) => (
        <WindowRows
          columns={columns}
          rows={rows}
          width={box.w}
          height={props.height}
          grid={props.grid}
        />
      )}
    />
  );
}

/**
 * The selected cell of a pointed table and its editor, drawn over the table's card where the cell
 * sits, from the window's rows (#1668): nothing until the window has arrived.
 */
export function PointedCellLayer(props: { readonly block: SceneBlock }): ReactNode {
  const content = useContext(PointedContentContext);
  const id = props.block.id;
  const state = useSyncExternalStore(
    (listener) => content?.subscribe(id, listener) ?? NOTHING,
    () => content?.state(id),
    () => content?.state(id),
  );
  return state?.kind === "loaded" ? <WindowCells block={props.block} rows={state.value} /> : null;
}

/**
 * Nothing to stop.
 */
const NOTHING = (): void => {};

/**
 * The cell layer over a window's rows, drawn again as the window changes.
 */
function WindowCells(
  props: { readonly block: SceneBlock; readonly rows: WindowedRows },
): ReactNode {
  const { rows } = props;
  useSyncExternalStore(
    (listener) => rows.onChange(listener),
    () => rows.state,
    () => rows.state,
  );
  const held = props.block.table?.columns ?? [];
  return <CellLayer block={props.block} table={windowTable(held, rows)} />;
}
