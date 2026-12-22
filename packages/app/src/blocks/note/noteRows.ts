/**
 * @module
 * A note's text read into the rows the kit's Note draws: `# Travel` a heading, a line with a
 * result an expression with it, any other line prose, and the line labeled `Total:` the value
 * of the Total strip, else the Total the note's Solve worker worked out (ADR-0165).
 */
import {
  listMarker,
  markdownItem,
  type MarkdownLine,
  markdownPlainText,
  parseMarkdownLine,
} from "@notorious/model/blocks";
import type { LineResult } from "../shared/contract.ts";

/**
 * One row of a note as the kit draws it.
 */
export type NoteRow =
  | {
    readonly kind: "heading";
    readonly text: string;
    /**
     * The line's number in the note, from 0, and the line read (#1742).
     */
    readonly line?: number;
    readonly parsed?: MarkdownLine;
  }
  | {
    readonly kind: "text";
    readonly text: string;
    readonly line?: number;
    readonly parsed?: MarkdownLine;
  }
  | {
    readonly kind: "line";
    /**
     * The line's number in the note, from 0.
     */
    readonly line: number;
    readonly text: string;
    readonly result: string | undefined;
    readonly error: string | undefined;
  };

/**
 * A note's rows, its Total and whether it works things out.
 */
export interface NoteRows {
  readonly rows: readonly NoteRow[];
  readonly total: string | undefined;
  readonly solve: boolean;
}

/**
 * The most rows a card draws; the kit says how many more there are past its own limit.
 */
const MAX_ROWS = 400;

/**
 * The marker a list item is drawn after its indent: its bullet, or its number as typed.
 */
export function itemMarker(parsed: MarkdownLine): string {
  const spaces = " ".repeat(parsed.indent * 2);
  if (parsed.kind === "bullet") {
    return `${spaces}${listMarker({ list: "bullet", indent: parsed.indent, number: 0 })} `;
  }
  return `${spaces}${parsed.number ?? 1}. `;
}

/**
 * A note's line as its card draws it (#170): a list item indented by its level with its bullet,
 * or its number as typed, before its text; any other line as it is. The note's text is unchanged.
 */
export function listedLine(line: string): string {
  const item = markdownItem(line);
  if (item === null) return line;
  const marker = item.list === "bullet"
    ? listMarker({ list: "bullet", indent: item.indent, number: 0 })
    : line.slice(item.marker, item.text - 1);
  return `${"\u00A0".repeat(item.indent * 2)}${marker}\u00A0${line.slice(item.text)}`;
}

/**
 * The row of note line `index`, `line`, given the result Solve worked out for it, if any: a blank
 * line keeps its row, so the card and the canvas's middle drawing agree line for line; a heading;
 * prose; or an expression with its answer. A line is an expression only when Solve calculated
 * it (#3938): digits, quotation marks or an operator never make one, so prose is drawn as prose
 * whether or not Solve has answered yet. A list item's marker is no operator, and a line with a
 * mark in it (`**10:40**`) is prose (#1742).
 */
function rowOf(line: string, index: number, result: LineResult | undefined): NoteRow {
  const parsed = parseMarkdownLine(line);
  if (parsed.kind === "blank") return { kind: "text", text: "", line: index, parsed };
  if (parsed.kind === "heading") {
    return { kind: "heading", text: markdownPlainText(parsed), line: index, parsed };
  }
  // Only what Solve calculated is a sum (#3938): a line with digits, quotation marks or an
  // operator and no result is prose, as the canvas and the editor read it.
  if (result === undefined) {
    return { kind: "text", text: listedLine(line), line: index, parsed };
  }
  return {
    kind: "line",
    line: index,
    text: listedLine(line),
    result: result === undefined || result.error ? undefined : result.text,
    error: result?.error ? result.text : undefined,
  };
}

/**
 * A note's text read into rows: `# Travel` a heading, a line with a result an expression with
 * it, any other line prose. The line labeled `Total:` gives the Total strip its value.
 */
export function noteRows(text: string, results: readonly LineResult[]): NoteRows {
  const byLine = new Map(results.map((result) => [result.line, result]));
  const rows: NoteRow[] = [];
  let total: string | undefined;
  // An empty note has no rows, not one blank one.
  const lines = text === "" ? [] : text.split(/\r?\n/).slice(0, MAX_ROWS);
  lines.forEach((line, index) => {
    const result = byLine.get(index);
    if (/^\s*total\s*:/i.test(line) && result !== undefined && !result.error) {
      total = result.text;
      return;
    }
    rows.push(rowOf(line, index, result));
  });
  return { rows, total, solve: results.length > 0 };
}

/**
 * The Total a note's card shows: the line the person labeled `Total:`, else `worked`, the Total
 * the note's Solve worker worked out, for a note Solve works out; undefined for none. The worker
 * gives no Total to a note with a `Total:` line, so the two never disagree.
 */
export function shownTotal(note: NoteRows, worked: string | undefined): string | undefined {
  if (note.total !== undefined) return note.total;
  return note.solve && worked !== undefined && worked.trim() !== "" ? worked : undefined;
}
