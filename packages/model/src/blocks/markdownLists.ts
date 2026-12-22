/**
 * @module
 * A note's lists, which stay Markdown in its text (#170, ADR-0121): a line that starts, after its
 * indent, with `- `, `* `, or a number and `. ` or `) ` is a list item, two spaces of indent a
 * level, four levels below the first at most. The note's editor and card draw the bullet, Solve
 * reads the line from after the marker, so `- 2 + 3` is 5, and the text itself never changes.
 */
import { MAX_INDENT } from "@notorious/protocol";

/**
 * A list item in a note's line: its level, its list, where its marker starts and where its text
 * starts after the marker's space, and its number for a numbered item.
 */
export interface MarkdownItem {
  readonly indent: number;
  readonly list: "bullet" | "ordered";
  readonly marker: number;
  readonly text: number;
  readonly number: number | null;
}

/**
 * The spaces one level of a note's list indents by, as Tab adds them.
 */
export const MARKDOWN_LEVEL = 2;

/**
 * A list line's start: its indent, then a bullet or a number of at most nine digits with its
 * full stop or bracket, then a space.
 */
const ITEM_START = /^( *)([-*]|(\d{1,9})[.)]) /;

/**
 * The list item a note's line is, or null for any other line.
 */
export function markdownItem(line: string): MarkdownItem | null {
  const found = ITEM_START.exec(line);
  if (found === null) return null;
  const spaces = found[1]?.length ?? 0;
  const digits = found[3];
  return {
    indent: Math.min(MAX_INDENT, Math.floor(spaces / MARKDOWN_LEVEL)),
    list: digits === undefined ? "bullet" : "ordered",
    marker: spaces,
    text: found[0].length,
    number: digits === undefined ? null : Number(digits),
  };
}

/**
 * A note's text with every list marker read as spaces, each line as long as it was, so Solve
 * works out `- 2 + 3` as 5 and every result stays on its own line.
 */
export function withoutListMarkers(text: string): string {
  return text.replace(
    /^( *)([-*]|\d{1,9}[.)]) /gm,
    (whole, indent: string) => indent + " ".repeat(whole.length - indent.length),
  );
}
