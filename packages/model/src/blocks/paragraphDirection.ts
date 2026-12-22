/**
 * @module
 * Which way a paragraph of a block's text reads (ADR-0311, #1057). Each paragraph, the text
 * between line feeds (a block's text breaks lines at line feeds only), takes its direction from its
 * first strong character, as `dir="auto"` does: a Hebrew or Arabic letter reads right to left, any
 * other letter left to right, and a paragraph with no letter yet (digits, spaces, an empty line)
 * left to right. The text between an isolate and its end is skipped, as the Unicode bidirectional
 * algorithm skips it (rule P2), so an isolated quotation does not decide the paragraph. Direction
 * marks and embeddings are never stripped from the text; a mark counts as the strong character it
 * is, and an override or embedding decides nothing, so pasted text cannot turn a paragraph by
 * itself.
 *
 * The page draws with `unicode-bidi: plaintext`, which is the same rule; this module is for what
 * the page does not draw: the canvas, which places a line by its paragraph's direction.
 */

/**
 * A reading direction.
 */
export type ParagraphDirection = "ltr" | "rtl";

/**
 * How far into a paragraph the search for a strong character goes. A paragraph whose first
 * thousands of characters are all neutral reads left to right.
 */
export const DIRECTION_SCAN_LIMIT = 4_096;

/**
 * What the search stops at, by group: 1 a right-to-left letter (Arabic digits and punctuation
 * share the script and have no direction) or mark; no group, a left-to-right letter or mark; 2 the
 * start of an isolate; 3 the end of an isolate; and a line feed, which ends the paragraph.
 */
const STOPS =
  /((?=\p{L})[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]|[‏؜])|[\p{L}‎]|([⁦-⁨])|(⁩)|\n/gu;

/**
 * The direction of the paragraph that starts at `start` in `text`: its first strong character
 * outside isolates, left to right when it has none. Reads at most {@link DIRECTION_SCAN_LIMIT}
 * characters and never past the paragraph's end.
 */
export function directionFrom(text: string, start = 0): ParagraphDirection {
  const first = Math.max(0, Math.trunc(start) || 0);
  let isolated = 0;
  for (const found of text.slice(first, first + DIRECTION_SCAN_LIMIT).matchAll(STOPS)) {
    if (found[0] === "\n") return "ltr";
    if (found[2] !== undefined) isolated += 1;
    else if (found[3] !== undefined) isolated = Math.max(0, isolated - 1);
    else if (isolated === 0) return found[1] === undefined ? "ltr" : "rtl";
  }
  return "ltr";
}

/**
 * Where the paragraph that holds `offset` starts: just after the line feed before it. A paragraph
 * longer than the search reads is taken to start where the search for it would end.
 */
export function paragraphStart(text: string, offset: number): number {
  const at = Math.min(text.length, Math.max(0, Math.trunc(offset) || 0));
  const lineFeed = at === 0 ? -1 : text.lastIndexOf("\n", at - 1);
  return Math.max(lineFeed + 1, at - DIRECTION_SCAN_LIMIT * 4);
}

/**
 * The direction of the paragraph that holds `offset`; a wrapped line of a paragraph reads as the
 * paragraph does, whatever it starts with.
 */
export function directionAt(text: string, offset: number): ParagraphDirection {
  return directionFrom(text, paragraphStart(text, offset));
}
