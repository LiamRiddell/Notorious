/**
 * @module
 * The one reader of a Markdown page's tables, for the tools and tests that hold a plan page to the
 * code or to itself (ADR-0716). It reads a table as GitHub draws it: a header, a divider, then a
 * row a line until a blank line, each bar ending a cell unless a backslash is before it. A page
 * that GitHub would draw with a row cut off or a cell moved is refused by its line, so no reader
 * works from half a table.
 */
import { FormatError } from "@notorious/validation/errors";

/**
 * One line of a table.
 */
export interface MarkdownRow {
  /**
   * The line it is on, the page's first line being 1.
   */
  readonly line: number;
  /**
   * The text of each cell as it is written, trimmed, an escaped bar still escaped.
   */
  readonly cells: readonly string[];
}

/**
 * One table of a page. Each of its rows has as many cells as its header.
 */
export interface MarkdownTable {
  /**
   * The headings the table is under, by their level: `headings[2]` is the text of its `##`
   * heading. A level with no heading above the table is undefined or empty.
   */
  readonly headings: readonly string[];
  readonly header: MarkdownRow;
  readonly rows: readonly MarkdownRow[];
}

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*$/;
const DIVIDER_CELL = /^:?-+:?$/;

/**
 * The cells of one line of a table.
 */
function readRow(text: string, line: number): MarkdownRow {
  const cells = text.trim().replace(/^\|/, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
  // The bar that closes the row leaves an empty piece after it, which is no cell.
  if (cells.length > 1 && cells.at(-1) === "") cells.pop();
  return { line, cells };
}

/**
 * The table whose lines are `lines`, the first of them on line `first` of the page.
 */
function readTable(
  lines: readonly string[],
  first: number,
  headings: readonly string[],
): MarkdownTable {
  const [header, divider, ...rows] = lines.map((text, index) => readRow(text, first + index));
  if (header === undefined || !divider?.cells.every((cell) => DIVIDER_CELL.test(cell))) {
    throw new FormatError({
      message: `line ${first}: a table row with no header and divider above it, ` +
        `as when a blank line cuts a table in two: ${lines[0]}`,
    });
  }
  // A merge marker, a line of text run into the table and a bar inside a cell all end here.
  const odd = [divider, ...rows].find((row) => row.cells.length !== header.cells.length);
  if (odd !== undefined) {
    throw new FormatError({
      message: `line ${odd.line}: a row of ${odd.cells.length} cell(s) in a table of ` +
        `${header.cells.length} (a bar inside a cell is written \\|, and a merge marker has to ` +
        `go): ${odd.cells[0]}`,
    });
  }
  return { headings, header, rows };
}

/**
 * Every table of a page, in order. Fenced code is not read. A row that belongs to no table and a
 * row with more or fewer cells than its header are refused with their line.
 */
export function readTables(markdown: string): MarkdownTable[] {
  const lines = markdown.split(/\r?\n/);
  const tables: MarkdownTable[] = [];
  let headings: string[] = [];
  let fenced = false;
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index] ?? "";
    if (FENCE.test(text)) fenced = !fenced;
    if (fenced) continue;
    const [, marks, title] = HEADING.exec(text) ?? [];
    if (marks !== undefined && title !== undefined) {
      // A heading ends every heading of its own level and below.
      headings = Array.from({ length: marks.length }, (_, level) => headings[level] ?? "");
      headings.push(title);
    }
    if (!text.trimStart().startsWith("|")) continue;
    const blank = lines.findIndex((line, at) => at > index && line.trim() === "");
    const end = blank === -1 ? lines.length : blank;
    tables.push(readTable(lines.slice(index, end), index + 1, headings));
    index = end;
  }
  return tables;
}
