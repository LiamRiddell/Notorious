/**
 * @module
 * Spreadsheet cells and lines of text pasted as a grid of stickies (#194, ADR-0096): one sticky
 * per non-empty cell, in the cells' rows and columns, or one per non-empty line in a grid of up
 * to ten columns; or the cells as one Markdown table in a note. The limits are the reference
 * whiteboard's: at most 5,000 cells or lines, 50 rows and 100 columns.
 *
 * ```mermaid
 * flowchart LR
 *   TABLE["table: rows of cells"] --> CELLS["cellSlots: trimmed, empty slots kept"]
 *   LINES["text, as lines"] --> LINE["lineSlots: ceil(sqrt(n)) columns, at most 10"]
 *   CELLS & LINE --> LIMITS{"5,000 cells, 50 rows, 100 columns?"}
 *   LIMITS -->|"within"| GRID["Slots placed 20 apart, centered on the point"]
 *   LIMITS -->|"past"| REFUSE["too_large: Too many cells"]
 *   TABLE --> MARKDOWN["markdownTable: one note"]
 * ```
 */
import { CommandError } from "./registry.ts";
import { MAX_PASTED_TEXT, normalizePasted, TOO_MUCH_TEXT } from "./pastedText.ts";

/**
 * The most cells or lines one paste makes stickies of.
 */
export const MAX_PASTED_CELLS = 5_000;

/**
 * The most rows of cells one paste takes.
 */
export const MAX_PASTED_ROWS = 50;

/**
 * The most columns of cells one paste takes.
 */
export const MAX_PASTED_COLUMNS = 100;

/**
 * The most columns lines are laid out in.
 */
export const MAX_LINE_COLUMNS = 10;

/**
 * The gap between pasted stickies, in board units.
 */
export const PASTED_GAP = 20;

/**
 * What a paste refused for its number of cells says.
 */
export const TOO_MANY_CELLS = "Too many cells to paste as stickies (limit 5,000)";

/**
 * One sticky's place in a pasted grid: its row and column, and its text.
 */
export interface GridSlot {
  readonly row: number;
  readonly column: number;
  readonly text: string;
}

/**
 * A grid's slots with its size in rows and columns.
 */
export interface PastedGrid {
  readonly rows: number;
  readonly columns: number;
  readonly slots: readonly GridSlot[];
}

/**
 * Refuses slots past the limits by name: more than 5,000 of them, more than 1,000,000 characters
 * in all, and for cells more than 50 rows or 100 columns.
 */
function checkGrid(grid: PastedGrid, cells: boolean): PastedGrid {
  const tooBig = cells && (grid.rows > MAX_PASTED_ROWS || grid.columns > MAX_PASTED_COLUMNS);
  if (grid.slots.length > MAX_PASTED_CELLS || tooBig) {
    throw new CommandError("too_large", TOO_MANY_CELLS);
  }
  let total = 0;
  for (const slot of grid.slots) total += slot.text.length;
  if (total > MAX_PASTED_TEXT) throw new CommandError("too_large", TOO_MUCH_TEXT);
  return grid;
}

/**
 * The slots of a table's cells: each trimmed, an empty one leaving its slot empty so the columns
 * stay aligned; empty rows and columns at the edges dropped. A row shorter than the rest leaves
 * its last slots empty.
 */
export function cellSlots(table: readonly (readonly string[])[]): PastedGrid {
  const cells = table.map((row) => row.map((cell) => normalizePasted(cell).trim()));
  const filled = (row: readonly string[]) => row.some((cell) => cell !== "");
  const first = cells.findIndex(filled);
  if (first === -1) return { rows: 0, columns: 0, slots: [] };
  const rows = cells.slice(first, cells.findLastIndex(filled) + 1);
  // Each filled cell keeps its row and column; the columns are counted from the first filled one.
  const slots: GridSlot[] = [];
  let left = Number.POSITIVE_INFINITY;
  let right = -1;
  rows.forEach((row, rowIndex) => {
    row.forEach((text, column) => {
      if (text === "") return;
      slots.push({ row: rowIndex, column, text });
      left = Math.min(left, column);
      right = Math.max(right, column);
    });
  });
  const shifted = slots.map((slot) => ({ ...slot, column: slot.column - left }));
  return checkGrid({ rows: rows.length, columns: right - left + 1, slots: shifted }, true);
}

/**
 * The slots of lines of text: each non-empty line trimmed, in a grid of `ceil(sqrt(n))` columns,
 * at most ten, filled a row at a time.
 */
export function lineSlots(text: string): PastedGrid {
  const lines = normalizePasted(text).split("\n").map((line) => line.trim()).filter((line) =>
    line !== ""
  );
  if (lines.length > MAX_PASTED_CELLS) throw new CommandError("too_large", TOO_MANY_CELLS);
  const columns = Math.min(MAX_LINE_COLUMNS, Math.ceil(Math.sqrt(lines.length)));
  const slots = lines.map((line, index) => ({
    row: Math.floor(index / columns),
    column: index % columns,
    text: line,
  }));
  const rows = columns === 0 ? 0 : Math.ceil(lines.length / columns);
  return checkGrid({ rows, columns, slots }, false);
}

/**
 * A table's cells as one Markdown table, its first row the header: each cell trimmed, a pipe in
 * it escaped and its line breaks made spaces; short rows filled with empty cells.
 */
export function markdownTable(table: readonly (readonly string[])[]): string {
  const grid = cellSlots(table);
  if (grid.slots.length === 0) return "";
  const rows = Array.from({ length: grid.rows }, () => Array<string>(grid.columns).fill(""));
  for (const slot of grid.slots) {
    const row = rows[slot.row];
    if (row !== undefined) row[slot.column] = slot.text.replace(/\n+/g, " ").replace(/\|/g, "\\|");
  }
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  const [header = [], ...body] = rows;
  return [line(header), line(header.map(() => "---")), ...body.map(line)].join("\n");
}
