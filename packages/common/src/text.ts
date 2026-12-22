/**
 * @module
 * Text helpers every package shares: text made safe to write into HTML or XML, and the check for
 * a broken character. Each takes a string and answers without keeping anything, so the editor's
 * check on every keystroke allocates nothing.
 */

/**
 * The five characters that end text or an attribute in markup.
 */
const MARKUP_CHARACTERS = /[&<>"']/g;

/**
 * The same five, for the quick look that skips text holding none of them.
 */
const ANY_MARKUP_CHARACTER = /[&<>"']/;

/**
 * The entity each of the five is written as.
 */
function entityOf(character: string): string {
  switch (character) {
    case "&":
      return "&amp;";
    case "<":
      return "&lt;";
    case ">":
      return "&gt;";
    case '"':
      return "&quot;";
    default:
      return "&#39;";
  }
}

/**
 * Text as HTML or XML writes it, inside an element or a quoted attribute alike: `&`, `<`, `>`, `"`
 * and `'` become `&amp;`, `&lt;`, `&gt;`, `&quot;` and `&#39;`, which both languages read.
 *
 * Every other character is left as it is, look-alikes and invisible ones included, since they
 * cannot end the text; a caller that must show them plainly cleans them first.
 *
 * @param text The text to write.
 * @returns The text with the five characters escaped; the same string when it holds none.
 */
export function escapeMarkup(text: string): string {
  if (!ANY_MARKUP_CHARACTER.test(text)) return text;
  return text.replace(MARKUP_CHARACTERS, entityOf);
}

/**
 * Whether text holds a broken character: half of a character made of two UTF-16 units (a lone
 * surrogate), which the board refuses and no encoding can write.
 *
 * @param text The text to look at.
 * @returns True when a high surrogate has no low one after it, or a low one no high one before it.
 */
export function hasLoneSurrogate(text: string): boolean {
  return !text.isWellFormed();
}
