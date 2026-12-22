/**
 * @module
 * How a block's list lines move as its text changes (#170, ADR-0121), as the board moves them. A
 * line's list format belongs to the line break that starts it, and the first line's to the block,
 * so text put in moves the lines after it down by the line breaks it holds, and the lines those
 * breaks start take exactly the formats the insertion names, or none; text taken out takes the
 * formats of the lines whose line breaks it took; and a list format set over a run sets every
 * line the run touches. The editors keep their lines in step with the board's through these, and
 * tests hold them to the board.
 */
import type { LineFormat, ListStyle } from "@notorious/protocol";
import { lineAt, lineStarts } from "./textMarks.ts";

/**
 * One line's format, its indent left out at 0, as the board reads it.
 */
export function lineFormat(line: number, list: ListStyle, indent: number): LineFormat {
  return indent === 0 ? { line, list } : { line, list, indent };
}

/**
 * Line formats in order of their lines.
 */
function inOrder(lines: LineFormat[]): LineFormat[] {
  return lines.sort((left, right) => left.line - right.line);
}

/**
 * How many line breaks a text holds.
 */
function breaksIn(text: string): number {
  let count = 0;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) count++;
  return count;
}

/**
 * The lines of `text` once `inserted` is put in at `at`: the lines after the one `at` is on move
 * down by the line breaks it holds, and the lines those breaks start take exactly `named`,
 * counted from 1 within the insertion as an insertion names them, or none.
 */
export function linesAfterInsert(
  lines: readonly LineFormat[],
  text: string,
  at: number,
  inserted: string,
  named: readonly LineFormat[] = [],
): LineFormat[] {
  const breaks = breaksIn(inserted);
  if (breaks === 0) return [...lines];
  const line = lineAt(lineStarts(text), at);
  const moved = lines.map((format) =>
    format.line > line ? { ...format, line: format.line + breaks } : format
  );
  const added = named
    .filter((format) => format.line >= 1 && format.line <= breaks)
    .map((format) => ({ ...format, line: line + format.line }));
  return inOrder([...moved, ...added]);
}

/**
 * The lines of `text` once `length` characters are taken out from `at`: the lines whose line
 * breaks went lose their formats, and the lines after them move up.
 */
export function linesAfterDelete(
  lines: readonly LineFormat[],
  text: string,
  at: number,
  length: number,
): LineFormat[] {
  if (length <= 0) return [...lines];
  const starts = lineStarts(text);
  const first = lineAt(starts, at);
  const last = lineAt(starts, at + length);
  const removed = last - first;
  if (removed === 0) return [...lines];
  return lines.flatMap((format) => {
    if (format.line <= first) return [format];
    return format.line <= last ? [] : [{ ...format, line: format.line - removed }];
  });
}

/**
 * The lines of `text` once a list format is set over `from` up to `to`: every line the run
 * touches, both ends counted, becomes a `list` item at `indent` (or keeps its own indent when
 * none is given), or a plain line with `list` null.
 */
export function linesAfterList(
  lines: readonly LineFormat[],
  text: string,
  from: number,
  to: number,
  list: ListStyle | null,
  indent?: number,
): LineFormat[] {
  const starts = lineStarts(text);
  const first = lineAt(starts, from);
  const last = lineAt(starts, to);
  const kept = lines.filter((format) => format.line < first || format.line > last);
  if (list === null) return kept;
  const set: LineFormat[] = [];
  for (let line = first; line <= last; line++) {
    const own = lines.find((format) => format.line === line)?.indent ?? 0;
    set.push(lineFormat(line, list, indent ?? own));
  }
  return inOrder([...kept, ...set]);
}

/**
 * Whether two sets of line formats are the same, a 0 indent and none read alike.
 */
export function sameLines(left: readonly LineFormat[], right: readonly LineFormat[]): boolean {
  const key = (lines: readonly LineFormat[]) =>
    lines.map((format) => `${format.line}:${format.list}:${format.indent ?? 0}`).sort().join(",");
  return left.length === right.length && key(left) === key(right);
}

/**
 * A list item as it is drawn: its list, its indent and, for a numbered item, its number.
 */
export interface ListItem {
  readonly list: ListStyle;
  readonly indent: number;
  readonly number: number;
}

/**
 * Each line's list item from each line's format (null for a plain line), numbered items counted
 * up at their level; a shallower item or a plain line starts the count again, as the Markdown
 * export numbers them.
 */
export function numberedItems(
  formats: readonly ({ readonly list: ListStyle; readonly indent: number } | null)[],
): (ListItem | null)[] {
  const counts: number[] = [];
  return formats.map((format) => {
    if (format === null) {
      counts.length = 0;
      return null;
    }
    counts.length = format.indent + 1;
    const number = format.list === "ordered" ? (counts[format.indent] ?? 0) + 1 : 0;
    counts[format.indent] = number;
    return { list: format.list, indent: format.indent, number };
  });
}

/**
 * Each of `count` lines' list item from a block's line formats, null for a plain line.
 */
export function listItems(lines: readonly LineFormat[], count: number): (ListItem | null)[] {
  const byLine = new Map(lines.map((format) => [format.line, format]));
  const formats = Array.from({ length: Math.max(0, count) }, (_, line) => {
    const format = byLine.get(line);
    return format === undefined ? null : { list: format.list, indent: format.indent ?? 0 };
  });
  return numberedItems(formats);
}

/**
 * The bullets of each level, deepest last.
 */
const BULLETS = ["\u2022", "\u25E6", "\u25AA", "\u2022", "\u25E6"] as const;

/**
 * What a list item is drawn after: its level's bullet, or its number and a full stop.
 */
export function listMarker(item: ListItem): string {
  if (item.list === "check") return "\u2610";
  if (item.list === "checked") return "\u2611";
  return item.list === "ordered" ? `${item.number}.` : BULLETS[item.indent] ?? "\u2022";
}

/**
 * What a list item's line starts with in Markdown: `1. ` for a numbered item, `- [ ] ` and
 * `- [x] ` for an open and a checked checklist item, `- ` for a bulleted one.
 */
export function markdownListStart(list: ListStyle, number: number): string {
  if (list === "ordered") return `${number}. `;
  if (list === "check") return "- [ ] ";
  return list === "checked" ? "- [x] " : "- ";
}
