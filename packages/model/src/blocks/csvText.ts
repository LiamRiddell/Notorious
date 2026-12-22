/**
 * @module
 * CSV as every export writes it (RFC 4180, CSV injection kept out), in a module of its own with no
 * imports, so a plugin's content writer reads it through `@notorious/model/blocks` without the
 * rest of the export.
 */

/**
 * A number as this export writes one, which a spreadsheet reads as a number, never a formula.
 */
const CSV_NUMBER = /^-?\d+(?:\.\d+)?$/;

/**
 * The first characters that make a spreadsheet read a cell as a formula (CSV injection).
 */
const CSV_FORMULA = /^[=+\-@\t\r]/;

/**
 * One cell as RFC 4180 writes it, always quoted, a quote inside doubled. Text a spreadsheet would
 * run as a formula (`=HYPERLINK(...)`, `+1`, `@SUM`) gets a leading apostrophe, which spreadsheets
 * show as text; a number this export wrote is left as it is. A broken character (a lone surrogate)
 * becomes U+FFFD, which UTF-8 can hold.
 */
export function csvCell(value: string): string {
  const whole = value.toWellFormed();
  const safe = CSV_FORMULA.test(whole) && !CSV_NUMBER.test(whole) ? `'${whole}` : whole;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * Rows as a CSV file: cells quoted, rows ended with CRLF as RFC 4180 says, and a byte order mark
 * first, which Excel needs to read UTF-8.
 */
export function csvTable(rows: readonly (readonly string[])[]): string {
  return `\uFEFF${rows.map((row) => `${row.map(csvCell).join(",")}\r\n`).join("")}`;
}
