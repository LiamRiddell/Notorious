/**
 * @module
 * Which of a note's lines may be sums (#1875). A line is a sum only when Solve calculated it
 * (#3938): the card, the canvas, the pictures and the exports draw as a sum only a line with a
 * result, and every other line is prose, set in the note's own face. Only the editor asks here,
 * for a line being typed that Solve has not worked out yet: digits, an operator or a currency sign
 * keep it in the mono face until Solve answers, so a sum does not change face as it is typed.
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
 * A character a sum cannot end with: an operator that takes a second part, `=` or an opening bracket.
 */
const OPEN_ENDING = /[+\-*/^=(]\s*$/;

/**
 * Whether a line that may be a sum stops short, as one being typed does (`12 *`, `price =`,
 * `sqrt(2`). The editor keeps such a line looking like a sum after Solve has worked it out and
 * given it no result, so the line does not change its face between two keystrokes (#3938).
 */
export function readsAsUnfinished(line: string): boolean {
  if (!readsAsExpression(line)) return false;
  const body = line.slice(markdownItem(line)?.text ?? 0);
  return OPEN_ENDING.test(body) || count(body, "(") > count(body, ")");
}

/**
 * How many times `mark` stands in `text`.
 */
function count(text: string, mark: string): number {
  return text.split(mark).length - 1;
}

/**
 * Whether a note's line may be a sum, by what follows its list marker, so the `-` of a list item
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
