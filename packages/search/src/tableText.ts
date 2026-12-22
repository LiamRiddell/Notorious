/**
 * @module
 * The words of a table as the index reads them (#1480, ADR-0331). A table keeps its words in
 * its cells, not in the block's text, so without this a table is found by its title alone. The
 * column names count as title words; the rows become the text, a line a row with its cells
 * separated by a tab and, when the row holds files, their names after the cells.
 */
import { cellText, cutWhole, rowCell } from "@notorious/model";
import type { TableData } from "@notorious/protocol";

/**
 * What the index reads from a table: its column names, which count as title words, and its rows,
 * a line each.
 */
export interface TableWords {
  readonly names: readonly string[];
  readonly lines: readonly string[];
}

/**
 * Line breaks and tabs inside a cell, which would split the cell's row across lines or fake the
 * edge of another cell.
 */
const CELL_BREAKS = /[\t\r\n\p{Zl}\p{Zp}]+/gu;

/**
 * A cell's text on one line, trimmed of the white space around it.
 */
function oneLine(value: string): string {
  return value.replace(CELL_BREAKS, " ").trim();
}

/**
 * The line a row reads as: each cell as it shows, then the names of its files, separated by tabs.
 * An empty string for a row that holds nothing to find.
 */
function rowLine(table: TableData, row: TableData["rows"][number]): string {
  const cells = table.columns.map((column) => oneLine(cellText(column, rowCell(row, column.id))));
  for (const file of row.files ?? []) cells.push(oneLine(file.name));
  return cells.some((cell) => cell !== "") ? cells.join("\t") : "";
}

/**
 * `lines` with the last one cut so that the lines joined by line breaks fit `limit` code units,
 * never between the two halves of a character.
 */
function cutLines(lines: readonly string[], limit: number): readonly string[] {
  const joined = lines.join("\n");
  if (joined.length <= limit) return lines;
  return cutWhole(joined, Math.max(0, limit)).split("\n");
}

/**
 * The words of `table`: its named columns, and a line for each row that holds anything, every
 * row in the table's own order. Reading stops once the lines add up to `limit` code units, since
 * the index cuts the text there, so a table of the most rows and columns costs no more than its
 * share of the text. The last line is cut on a whole character to fit `limit`.
 */
export function tableWordsOf(table: TableData, limit: number): TableWords {
  const names = table.columns.map((column) => oneLine(column.name)).filter((name) => name !== "");
  const lines: string[] = [];
  let used = 0;
  for (const row of table.rows) {
    if (used >= limit) break;
    const line = rowLine(table, row);
    if (line === "") continue;
    lines.push(line);
    // The line break that joins it to the next counts, too.
    used += line.length + 1;
  }
  return { names, lines: cutLines(lines, limit) };
}
