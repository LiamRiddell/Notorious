/**
 * @module
 * Spreadsheet cells on the clipboard (#194, ADR-0096): plain text where at least two lines hold a
 * tab is read as tab-separated cells, quoted the way Excel and Google Sheets quote a cell holding
 * a tab, a line break or a quote; otherwise HTML holding a `<table>` is read a row and a cell at a
 * time, each cell's markup read as text. Anything else is no table. Reading never runs anything:
 * it only splits text.
 */
import { CommandError, htmlToMarkdown, MAX_PASTED_HTML } from "@notorious/commands";

/**
 * The most rows and cells a clipboard is read for; past them the rest is left off and the paste
 * is refused by its limits.
 */
const MAX_READ_ROWS = 5_001;
const MAX_READ_CELLS = 5_001;

/**
 * Tab-separated cells: a cell starting with a quote runs to its closing quote, a doubled quote
 * inside it standing for one, and may hold tabs and line breaks.
 */
export function tabSeparated(text: string): string[][] {
  return separated(text, "\t");
}

/**
 * Comma-separated cells, as a CSV file holds them (RFC 4180), quoted the same way (#195).
 */
export function commaSeparated(text: string): string[][] {
  return separated(text, ",");
}

/**
 * Cells split by `separator` and lines, a quoted cell holding separators, line breaks and doubled
 * quotes, read for at most MAX_READ_ROWS rows.
 */
function separated(text: string, separator: "\t" | ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  // Whether the cell holds anything yet, an empty quoted cell included (#809).
  let started = false;
  let at = 0;
  let cells = 0;
  const endCell = () => {
    row.push(cell);
    cell = "";
    started = false;
    cells++;
  };
  while (at < text.length && rows.length < MAX_READ_ROWS && cells < MAX_READ_CELLS * 4) {
    const character = text[at] ?? "";
    // A quoted cell, only when the quote opens it.
    if (character === '"' && !started) {
      const end = closingQuote(text, at + 1);
      cell = text.slice(at + 1, end).replaceAll('""', '"');
      started = true;
      at = end + 1;
      continue;
    }
    if (character === separator) endCell();
    else if (character === "\n" || character === "\r") {
      endCell();
      rows.push(row);
      row = [];
      if (character === "\r" && text[at + 1] === "\n") at++;
    } else {
      // A run of plain characters is taken in one slice, so a long cell costs one copy.
      const stop = plainRunEnd(text, at, separator);
      cell += text.slice(at, stop);
      started = true;
      at = stop;
      continue;
    }
    at++;
  }
  if (started || row.length > 0) {
    endCell();
    rows.push(row);
  }
  return rows;
}

/**
 * Where a run of plain characters starting at `from` ends: the next separator or line break, or
 * the end of the text. A quote inside a cell is a plain character.
 */
function plainRunEnd(text: string, from: number, separator: "\t" | ","): number {
  let at = from;
  while (at < text.length) {
    const character = text[at];
    if (character === separator || character === "\n" || character === "\r") return at;
    at++;
  }
  return at;
}

/**
 * Where a quoted cell starting at `from` ends: its closing quote (one not doubled), or the end.
 */
function closingQuote(text: string, from: number): number {
  let at = from;
  for (;;) {
    const quote = text.indexOf('"', at);
    if (quote === -1) return text.length;
    if (text[quote + 1] !== '"') return quote;
    at = quote + 2;
  }
}

/**
 * Whether plain text is cells: at least two of its lines hold a tab.
 */
export function looksTabSeparated(text: string): boolean {
  let tabbed = 0;
  for (const piece of text.split("\n", MAX_READ_ROWS)) {
    if (piece.includes("\t")) tabbed++;
    if (tabbed >= 2) return true;
  }
  return false;
}

/**
 * The cells of the first `<table>` in HTML, a row per `<tr>` and a cell per `<td>` or `<th>`,
 * each cell's markup read as text; null when it holds no table.
 */
export function htmlTable(html: string): string[][] | null {
  // HTML past the paste's limit is no table to read; the paste refuses it by its size (#806).
  if (html.length > MAX_PASTED_HTML) return null;
  const lower = asciiLower(html);
  const start = lower.indexOf("<table");
  if (start === -1) return null;
  const end = lower.indexOf("</table", start);
  const body = end === -1 ? html.slice(start) : html.slice(start, end);
  const lowerBody = lower.slice(start, end === -1 ? lower.length : end);
  const rows: string[][] = [];
  let at = lowerBody.indexOf("<tr");
  let cells = 0;
  while (at !== -1 && rows.length < MAX_READ_ROWS && cells < MAX_READ_CELLS * 4) {
    const next = lowerBody.indexOf("<tr", at + 3);
    const rowHtml = body.slice(at, next === -1 ? body.length : next);
    const row = readCells(rowHtml);
    // A cell that converts to more than a note holds (#805) makes no table; the paste refuses it.
    if (row === null) return null;
    cells += row.length;
    rows.push(row);
    at = next;
  }
  return rows;
}

/**
 * The cells of one row's HTML, or null when a cell is too large to read as text.
 */
function readCells(rowHtml: string): string[] | null {
  try {
    return rowCells(rowHtml);
  } catch (error) {
    if (error instanceof CommandError) return null;
    throw error;
  }
}

/**
 * The cells of one row's HTML, each read as text on one line.
 */
function rowCells(rowHtml: string): string[] {
  const lower = asciiLower(rowHtml);
  const cells: string[] = [];
  const opening = /<t[dh][\s>]/g;
  const starts: number[] = [];
  for (let found = opening.exec(lower); found !== null; found = opening.exec(lower)) {
    if (starts.length >= MAX_READ_CELLS) break;
    starts.push(found.index);
  }
  // The `>` closing each cell's tag is found once and kept until a later cell passes it, so a
  // row of tags with no `>` costs one scan, not one for each cell (#806).
  let open = -1;
  for (const [index, start] of starts.entries()) {
    if (open < start) open = rowHtml.indexOf(">", start);
    if (open === -1) break;
    const stop = starts[index + 1] ?? rowHtml.length;
    const inner = rowHtml.slice(open + 1, stop).replace(/<\/t[dh]\s*>[\s\S]*$/i, "");
    cells.push(htmlToMarkdown(inner).replace(/\s*\n\s*/g, " "));
  }
  return cells;
}

/**
 * `text` with only its ASCII letters lowercased, so every position in it is the same position
 * in `text`. A full lowercase does not keep them: `İ` becomes two characters, and positions
 * found in it would slice the wrong part of the HTML (#806).
 */
export function asciiLower(text: string): string {
  return text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/**
 * The cells a clipboard holds, from its plain text when at least two lines hold a tab, else from
 * the first table in its HTML; null when it holds none.
 */
export function clipboardTable(
  plain: string,
  html: string,
): string[][] | null {
  if (looksTabSeparated(plain)) return tabSeparated(plain);
  return htmlTable(html);
}
