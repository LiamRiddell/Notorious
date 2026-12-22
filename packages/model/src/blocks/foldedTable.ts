/**
 * @module
 * What a collapsed table's header says (collapsible-cards.md, ADR-0189, #1507): a title that names
 * the table even when nobody gave it one, and how many rows it holds. Pure functions of the
 * table's title and data, in the model's blocks entry so the canvas's header and the app's card
 * read the same rule, each only when those change.
 *
 * The title is the table's own title; else the first cell with something to read in it, going
 * along each row and then down the rows in the table's own order (never the view's, which is only
 * how the rows are shown), cut at 80 characters; else nothing, which the kit draws as "Untitled
 * table". The summary is the count of every row the table holds, filtered out or not, since the
 * header says what the table holds and not what a person's view of it shows. Only the first
 * `FOLDED_CELLS_READ` cells are looked at, so a table of any size costs no more to fold than a
 * small one.
 *
 * ```mermaid
 * flowchart LR
 *   T["Own title"] -->|empty| C["First cell with text, 80 characters"] -->|none| U["Untitled table"]
 *   R["Every row"] --> N["N rows"]
 * ```
 */
import type { TableData } from "@notorious/protocol";
import { FOLDED_TEXT_LIMIT, shownText } from "./foldedHeader.ts";
import { cellText, rowCell } from "./tableValues.ts";

/**
 * The most cells looked at for a title: far more than any header needs, few enough that a table
 * of every cell the limits allow, all empty, costs a moment.
 */
export const FOLDED_CELLS_READ = 10_000;

/**
 * The title a collapsed table shows: its own title when it has one to read, else the first cell
 * with something to read in it, cut at 80 characters; empty when it has neither, which the kit
 * draws as "Untitled table". Text that draws nothing or turns the text around (zero-width
 * spaces, direction overrides) does not count as something to read, and is left out of a title
 * taken from a cell.
 */
export function foldedTableTitle(title: string, table: TableData): string {
  if (shownText(title, Number.MAX_SAFE_INTEGER) !== "") return title;
  let looked = 0;
  for (const row of table.rows) {
    for (const column of table.columns) {
      if (looked >= FOLDED_CELLS_READ) return "";
      looked += 1;
      const shown = shownText(cellText(column, rowCell(row, column.id)), FOLDED_TEXT_LIMIT);
      if (shown !== "") return shown;
    }
  }
  return "";
}

/**
 * How many rows a collapsed table says it holds: every row, not only the rows its view shows.
 */
export function foldedRowCount(table: TableData): number {
  return table.rows.length;
}

/**
 * Whether two tables hold the same columns, rows, cells and files, which is what someone else
 * changing a collapsed table is news about (the activity dot, ADR-0166). The view (its sort,
 * filters, groups and layout) is how the table is shown and not what it holds, so it is not
 * compared. A table equal by identity is the same without a look; a different count of columns or
 * rows is told at once; the cells are compared only when everything before them matched.
 */
export function sameTableContent(one: TableData, other: TableData): boolean {
  if (one === other) return true;
  if (one.columns.length !== other.columns.length || one.rows.length !== other.rows.length) {
    return false;
  }
  if (JSON.stringify(one.columns) !== JSON.stringify(other.columns)) return false;
  return one.rows.every((row, at) => {
    const twin = other.rows[at];
    return twin !== undefined && sameRow(row, twin);
  });
}

/**
 * Whether two rows hold the same id, place in the order, cells and files.
 */
function sameRow(one: TableData["rows"][number], other: TableData["rows"][number]): boolean {
  if (one === other) return true;
  if (one.id !== other.id || one.order !== other.order) return false;
  const keys = Object.keys(one.cells);
  if (keys.length !== Object.keys(other.cells).length) return false;
  if (
    !keys.every((key) => Object.hasOwn(other.cells, key) && one.cells[key] === other.cells[key])
  ) {
    return false;
  }
  return JSON.stringify(one.files ?? []) === JSON.stringify(other.files ?? []);
}
