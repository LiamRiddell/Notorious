/**
 * @module
 * Where a table's cells sit in its grid, and how the keyboard moves between them (#1409,
 * ADR-0331). The grid is laid out as its card draws it: the title bar, the row of column names,
 * then each group's heading and its rows, in the order its view shows them; the columns side by
 * side from the card's inner left edge, each as wide as it says. Every place is in board units
 * from the inside of the card's border, so the card's editor and a press on the board read the
 * same cell. Only the grid layout has cells to step through; a table shown as cards has none.
 *
 * ```mermaid
 * flowchart LR
 *   TABLE["The table and its view"] --> PLACES["gridPlaces: rows and columns in order"]
 *   PLACES --> AT["cellAt: the cell under a board point"]
 *   PLACES --> NAME["columnAt: the column whose name is under it"]
 *   PLACES --> BOX["cellBox: where the cell's editor goes"]
 *   PLACES --> STEP["steppedCell: arrows, Tab, Enter, Home and End"]
 * ```
 */
import type { TableColumn, TableData, TableRow } from "@notorious/protocol";
import {
  columnWidth,
  TABLE_GROUP_HEIGHT,
  TABLE_HEADER_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_TITLE_HEIGHT,
  tableLayout,
} from "./tableLayout.ts";
import { shownRows } from "./tableValues.ts";

/**
 * The width of a table card's border, in board units: its places start inside it.
 */
export const TABLE_BORDER_WIDTH = 1;

/**
 * One cell of a table, named by its row and its column.
 */
export interface TableCellRef {
  readonly row: string;
  readonly column: string;
}

/**
 * A row the grid shows and the top of its line, in board units from inside the card's border.
 */
export interface GridRowPlace {
  readonly row: TableRow;
  readonly top: number;
}

/**
 * A column the grid shows, its left edge and its width, in board units from inside the border.
 */
export interface GridColumnPlace {
  readonly column: TableColumn;
  readonly left: number;
  readonly width: number;
}

/**
 * Where a table's grid draws its rows and its columns, each list in order.
 */
export interface GridPlaces {
  readonly rows: readonly GridRowPlace[];
  readonly columns: readonly GridColumnPlace[];
}

/**
 * A cell's box, in board units from inside the card's border.
 */
export interface CellBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The ways the keyboard moves from a cell: a row up or down, a column left or right, the next
 * or previous cell in reading order (Tab and Shift+Tab, wrapping to the next or previous row),
 * the first or last cell of the row (Home and End), the first or last row of the column (Ctrl
 * with Up or Down), and the table's first or last cell (Ctrl with Home or End).
 */
export type CellStep =
  | "up"
  | "down"
  | "left"
  | "right"
  | "next"
  | "previous"
  | "rowStart"
  | "rowEnd"
  | "top"
  | "bottom"
  | "first"
  | "last";

/**
 * No places: a table shown as cards, or one with no columns.
 */
const NO_PLACES: GridPlaces = Object.freeze({
  rows: Object.freeze([]),
  columns: Object.freeze([]),
});

/**
 * Where a table's grid draws each row it shows and each column, in the view's order: rows under
 * the title bar and the row of names, each group's heading before its rows. A table shown as
 * cards, or with no columns, has no places.
 */
export function gridPlaces(table: TableData): GridPlaces {
  if (tableLayout(table) !== "grid" || table.columns.length === 0) return NO_PLACES;
  const shown = shownRows(table);
  const rows: GridRowPlace[] = [];
  let top = TABLE_TITLE_HEIGHT + TABLE_HEADER_HEIGHT;
  for (const group of shown.groups) {
    if (shown.grouped) top += TABLE_GROUP_HEIGHT;
    for (const row of group.rows) {
      rows.push({ row, top });
      top += TABLE_ROW_HEIGHT;
    }
  }
  const columns: GridColumnPlace[] = [];
  let left = 0;
  for (const column of table.columns) {
    const width = columnWidth(column);
    columns.push({ column, left, width });
    left += width;
  }
  return { rows, columns };
}

/**
 * The place of the last entry whose start is at or before `at`, found by halving the list, or
 * undefined when `at` is before the first.
 */
function placeAt<Place>(
  places: readonly Place[],
  start: (place: Place) => number,
  at: number,
): Place | undefined {
  let low = 0;
  let high = places.length - 1;
  let found: Place | undefined;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const place = places[middle];
    if (place === undefined) break;
    if (start(place) <= at) {
      found = place;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * The cell under a point `x` and `y` board units from the top left corner of a table's card
 * (its outer corner, border and all), or null for a point on its title bar, its row of names, a
 * group's heading, its foot or past its last column.
 */
export function cellAt(table: TableData, x: number, y: number): TableCellRef | null {
  const inner = { x: x - TABLE_BORDER_WIDTH, y: y - TABLE_BORDER_WIDTH };
  if (!Number.isFinite(inner.x) || !Number.isFinite(inner.y) || inner.x < 0) return null;
  const places = gridPlaces(table);
  const row = placeAt(places.rows, (place) => place.top, inner.y);
  if (row === undefined || inner.y >= row.top + TABLE_ROW_HEIGHT) return null;
  const column = placeAt(places.columns, (place) => place.left, inner.x);
  if (column === undefined || inner.x >= column.left + column.width) return null;
  return { row: row.row.id, column: column.column.id };
}

/**
 * The id of the column whose name is under a point `x` and `y` board units from the top left
 * corner of a table's card, on its row of names (#1410), or null anywhere else: its title bar,
 * its rows, past its last column, or on a table shown as cards or with no columns.
 */
export function columnAt(table: TableData, x: number, y: number): string | null {
  const inner = { x: x - TABLE_BORDER_WIDTH, y: y - TABLE_BORDER_WIDTH };
  if (!Number.isFinite(inner.x) || !Number.isFinite(inner.y) || inner.x < 0) return null;
  if (inner.y < TABLE_TITLE_HEIGHT || inner.y >= TABLE_TITLE_HEIGHT + TABLE_HEADER_HEIGHT) {
    return null;
  }
  const places = gridPlaces(table);
  const column = placeAt(places.columns, (place) => place.left, inner.x);
  if (column === undefined || inner.x >= column.left + column.width) return null;
  return column.column.id;
}

/**
 * Where a cell's box sits, in board units from inside the card's border, or null for a cell the
 * grid does not show: its row filtered out or gone, or its column gone.
 */
export function cellBox(table: TableData, cell: TableCellRef): CellBox | null {
  const places = gridPlaces(table);
  const row = places.rows.find((place) => place.row.id === cell.row);
  const column = places.columns.find((place) => place.column.id === cell.column);
  if (row === undefined || column === undefined) return null;
  return { x: column.left, y: row.top, w: column.width, h: TABLE_ROW_HEIGHT };
}

/**
 * Whether the grid shows a cell: its row passes the view's filters and its column is there.
 */
export function showsCell(table: TableData, cell: TableCellRef): boolean {
  return cellBox(table, cell) !== null;
}

/**
 * The first cell the grid shows, or null when it shows none.
 */
export function firstCell(table: TableData): TableCellRef | null {
  const places = gridPlaces(table);
  const row = places.rows[0];
  const column = places.columns[0];
  return row === undefined || column === undefined
    ? null
    : { row: row.row.id, column: column.column.id };
}

/**
 * A row and a column index moved by `step` in a grid of `rows` by `columns`, held at its edges;
 * Tab and Shift+Tab wrap to the next or previous row.
 */
function steppedIndex(
  at: { readonly row: number; readonly column: number },
  step: CellStep,
  rows: number,
  columns: number,
): { readonly row: number; readonly column: number } {
  const lastRow = rows - 1;
  const lastColumn = columns - 1;
  // Each step is held at the grid's edges; only Tab and Shift+Tab carry over to another row.
  switch (step) {
    case "up":
      return { row: Math.max(0, at.row - 1), column: at.column };
    case "down":
      return { row: Math.min(lastRow, at.row + 1), column: at.column };
    case "left":
      return { row: at.row, column: Math.max(0, at.column - 1) };
    case "right":
      return { row: at.row, column: Math.min(lastColumn, at.column + 1) };
    case "next":
      if (at.column < lastColumn) return { row: at.row, column: at.column + 1 };
      return at.row < lastRow ? { row: at.row + 1, column: 0 } : at;
    case "previous":
      if (at.column > 0) return { row: at.row, column: at.column - 1 };
      return at.row > 0 ? { row: at.row - 1, column: lastColumn } : at;
    case "rowStart":
      return { row: at.row, column: 0 };
    case "rowEnd":
      return { row: at.row, column: lastColumn };
    case "top":
      return { row: 0, column: at.column };
    case "bottom":
      return { row: lastRow, column: at.column };
    case "first":
      return { row: 0, column: 0 };
    case "last":
      return { row: lastRow, column: lastColumn };
  }
}

/**
 * The cell the keyboard moves to from `from` by `step`, as a spreadsheet moves: held at the
 * grid's edges, Tab wrapping to the next row. A cell the grid no longer shows moves to the first
 * cell; null when the grid shows none.
 */
export function steppedCell(
  table: TableData,
  from: TableCellRef,
  step: CellStep,
): TableCellRef | null {
  const places = gridPlaces(table);
  if (places.rows.length === 0 || places.columns.length === 0) return null;
  const row = places.rows.findIndex((place) => place.row.id === from.row);
  const column = places.columns.findIndex((place) => place.column.id === from.column);
  if (row < 0 || column < 0) return firstCell(table);
  const to = steppedIndex({ row, column }, step, places.rows.length, places.columns.length);
  const toRow = places.rows[to.row];
  const toColumn = places.columns[to.column];
  return toRow === undefined || toColumn === undefined
    ? null
    : { row: toRow.row.id, column: toColumn.column.id };
}

/**
 * Whether two cells are the same cell.
 */
export function sameCell(one: TableCellRef | null, other: TableCellRef | null): boolean {
  if (one === null || other === null) return one === other;
  return one.row === other.row && one.column === other.column;
}
