/**
 * @module
 * Whether a block's text holds anything a person can see (#172): a text block left holding only
 * spaces, tabs, line breaks or characters that draw nothing is empty, and is removed when its
 * edit ends. Look-alike blanks count as blank too (the Hangul fillers, the zero-width joiners,
 * direction marks, variation selectors), so text that looks empty is never kept as an invisible
 * block nobody can select.
 */

/**
 * Every character that draws nothing: white space (Unicode's, with the no-break space and the
 * line and paragraph separators), the soft hyphen, the combining grapheme joiner, the Arabic
 * letter mark, the Hangul fillers, the Khmer and Mongolian vowel marks that draw nothing, the
 * zero-width space, joiners and direction marks, the embedding and isolate controls, the word
 * joiner and invisible operators, the variation selectors and the byte order mark. Written as
 * escapes, so the characters stay visible here.
 */
const INVISIBLE =
  /[\s\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/gu;

/**
 * True when `text` holds nothing a person can see.
 */
export function isBlankText(text: string): boolean {
  return text.replace(INVISIBLE, "").length === 0;
}
