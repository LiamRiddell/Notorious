/**
 * @module
 * Which of a note's lines read as sums (#1875): a line with digits, an operator or a currency
 * sign is an expression row, set in the mono face so its numbers line up, and any other line is
 * prose, set in the note's own face. The card, the canvas's middle drawing and the inline editor
 * all ask here, so a line keeps its face at every zoom and while it is edited.
 */
import { markdownItem } from "./markdownLists.ts";
import { parseMarkdownLine } from "./markdownLine.ts";

/**
 * A character a sum is written with: a digit, an operator or a currency sign.
 */
const SUM_CHARACTER = /[0-9=+*/^%$£€¥]/;

/**
 * Whether text with no answer still reads as a sum: digits, operators or a currency sign.
 */
export function looksLikeExpression(text: string): boolean {
  return SUM_CHARACTER.test(text);
}

/**
 * Whether a note's line reads as a sum by what follows its list marker, so the `-` of a list item
 * or the digits of its number are never taken for one (#170).
 */
export function readsAsExpression(line: string): boolean {
  // A heading, a task item, a quote or a divider, and a line with a mark in it (`**10:40**`), is
  // prose whatever digits it holds (#1742).
  const read = parseMarkdownLine(line);
  if (read.kind !== "prose" && read.kind !== "bullet" && read.kind !== "ordered") return false;
  if (read.marked) return false;
  return looksLikeExpression(line.slice(markdownItem(line)?.text ?? 0));
}
