/**
 * @module
 *
 * How the build tools print. A tool's printed lines are its result, so they go to the standard
 * streams directly rather than through `console`, which the `no-console` lint keeps out of
 * shipped code; the line writing itself is `printing.ts`, and this file adds tables.
 */
import { ownField } from "@notorious/validation";
import { printLine } from "./printing.ts";

export { type ByteWriter, printError, printLine, writeLine } from "./printing.ts";

/**
 * The lines of a table of `rows`, as a benchmark prints its results: a header of every field
 * any row has of its own, in the order first seen, then a line per row. Numbers line up on the
 * right, other values on the left, and a field a row lacks (or holds behind a getter) is blank.
 */
export function formatTable(rows: readonly object[]): string[] {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  if (columns.length === 0) return [];
  const values = rows.map((row) => columns.map((column) => ownField(row, column)));
  const cells = values.map((line) => line.map(cellText));
  const widths = columns.map((column, index) =>
    Math.max(column.length, ...cells.map((line) => line[index]?.length ?? 0))
  );
  const header = columns.map((column, index) => column.padEnd(widths[index] ?? 0));
  const body = values.map((line, row) =>
    line.map((value, index) => {
      const text = cells[row]?.[index] ?? "";
      const width = widths[index] ?? 0;
      return typeof value === "number" ? text.padStart(width) : text.padEnd(width);
    })
  );
  return [header, ...body].map((line) => line.join("  ").trimEnd());
}

/**
 * Prints a table of `rows` to standard output, as `formatTable` lays it out.
 */
export function printTable(rows: readonly object[]): void {
  for (const line of formatTable(rows)) printLine(line);
}

/**
 * A value as one table cell: text as it is, nothing as blank, anything else as JSON.
 */
function cellText(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  if (
    typeof value === "number" || typeof value === "bigint" ||
    typeof value === "boolean"
  ) {
    return String(value);
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch (error) {
    // A value JSON cannot hold (a cycle, a big integer) throws a TypeError and is shown by name.
    // Anything else was thrown by the value's own getter or toJSON: it is the value's, so the
    // cell says what kind of thing it threw, never reading it.
    return error instanceof TypeError ? "(unreadable)" : `(unreadable: a ${typeof error} thrown)`;
  }
}
