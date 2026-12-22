/**
 * @module
 * Moving the keyboard across the cells of a windowed row (#1732): in a grid drawn as rows of cards,
 * Left and Right step one card, Up and Down one card in the same column of the next row, and Home
 * and End go to the first and last card. A step past an edge of a row goes on to the row before or
 * after, landing at its far end. The reading of a key is pure; the list applies it to the page.
 */

/**
 * The selector of what in a cell takes the keyboard: its first control.
 */
export const CELL_CONTROLS =
  "button, a[href], input, textarea, select, [tabindex]:not([tabindex='-1'])";

/**
 * Where a key sends the keyboard: to cell `cell` of the row `row` rows on (or `"first"` and
 * `"last"` for the ends of the list), where `cell` is a number, or `"last"` for the row's last cell.
 */
export interface CellStep {
  readonly row: number | "first" | "last";
  readonly cell: number | "last" | null;
}

/**
 * What `key` does from cell `at` of a row of `count` cells, or null for a key that moves nothing.
 * Left and Right stay in the row until its edge; Up and Down keep the column; Home and End go to
 * the list's first and last cell. A cell or count that is not a whole number is read as the first.
 * Under right-to-left writing (`rtl`) the horizontal keys are flipped, since the first cell is at
 * the right: Right steps back and Left steps on.
 */
export function cellStep(key: string, at: number, count: number, rtl = false): CellStep | null {
  const whole = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (whole < 1) return null;
  const here = Number.isFinite(at) ? Math.min(whole - 1, Math.max(0, Math.floor(at))) : 0;
  switch (horizontal(key, rtl)) {
    case "ArrowLeft":
      return here > 0 ? { row: 0, cell: here - 1 } : { row: -1, cell: "last" };
    case "ArrowRight":
      return here < whole - 1 ? { row: 0, cell: here + 1 } : { row: 1, cell: 0 };
    case "ArrowUp":
      return { row: -1, cell: here };
    case "ArrowDown":
      return { row: 1, cell: here };
    case "Home":
      return { row: "first", cell: 0 };
    case "End":
      return { row: "last", cell: "last" };
    default:
      return null;
  }
}

/**
 * The key as the order of the cells reads it: Left and Right swapped under right-to-left writing,
 * where the cell before is on the right. Other keys are the same.
 */
function horizontal(key: string, rtl: boolean): string {
  if (!rtl) return key;
  return key === "ArrowLeft" ? "ArrowRight" : key === "ArrowRight" ? "ArrowLeft" : key;
}

/**
 * The index of the cell a step lands on in a row of `count` cells: a column past the row's end (the
 * last row is often short) lands on its last cell, and a row with no cells has none.
 */
export function landingCell(cell: number | "last", count: number): number | null {
  if (!Number.isFinite(count) || count < 1) return null;
  const last = Math.floor(count) - 1;
  if (cell === "last") return last;
  return Number.isFinite(cell) ? Math.min(last, Math.max(0, Math.floor(cell))) : 0;
}

/**
 * Where the keyboard lands: row `row` of the list, and in it cell `cell`, or null for its first control.
 */
export interface Landing {
  readonly row: number;
  readonly cell: number | "last" | null;
}

/**
 * Where `key` takes the keyboard from row `at` of `count` rows, given the focused cell's place in
 * its row and how many cells the row holds. Null where the key moves nothing or the step would
 * leave the list. `rtl` flips Left and Right (see `cellStep`).
 */
export function landingFor(
  key: string,
  at: number,
  count: number,
  cells: { readonly at: number; readonly count: number },
  rtl = false,
): Landing | null {
  const last = Math.floor(count) - 1;
  if (!Number.isFinite(count) || last < 0 || !Number.isFinite(at)) return null;
  const step = cellStep(key, cells.at, cells.count, rtl);
  if (step === null) return null;
  const row = step.row === "first" ? 0 : step.row === "last" ? last : Math.floor(at) + step.row;
  // A step past the first or last row stays where it is.
  return row < 0 || row > last ? null : { row, cell: step.cell };
}

/**
 * The cell `key` moves to along one row of `count` cells from cell `at`: Left and Right one cell,
 * Home and End the ends, and no further than the ends. Null for another key or an empty row.
 * Under right-to-left writing (`rtl`) Left and Right are flipped: Left goes on, Right goes back.
 */
export function alongRow(key: string, at: number, count: number, rtl = false): number | null {
  const whole = Number.isFinite(count) ? Math.floor(count) : 0;
  if (whole < 1) return null;
  const here = Number.isFinite(at) ? Math.min(whole - 1, Math.max(0, Math.floor(at))) : 0;
  const along = horizontal(key, rtl);
  if (along === "ArrowRight") return Math.min(whole - 1, here + 1);
  if (along === "ArrowLeft") return Math.max(0, here - 1);
  if (key === "Home") return 0;
  return key === "End" ? whole - 1 : null;
}
