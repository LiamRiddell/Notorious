/**
 * @module
 * Where the words to replace sit in a text (#1252): a plain, literal search with the two options
 * a person can set, match case and whole word. It is not the search index: the index finds near
 * spellings and word starts, which is right for finding and wrong for changing, so a replace
 * changes only the characters that are exactly the words typed.
 *
 * - The words are text, never a pattern: `.*`, `\d`, `$&` and `(a|b)` mean themselves, and the
 *   replacement is inserted as typed, so `$1` stays `$1`.
 * - Without match case, letters match in either case. The comparison folds each character on its
 *   own and keeps the text's length, so every position found is a position in the real text.
 *   Accents and look-alike letters are never folded: `cafe` does not find `café`, and a Latin
 *   `a` does not find a Cyrillic `а`.
 * - With whole word, a match must not touch a letter, a digit, a combining mark or an underscore
 *   on a side where the match itself ends in one.
 * - Matches are found left to right and never overlap, so `aa` in `aaaa` is two matches.
 * - A match never cuts a surrogate pair in half.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["A text, the words, the options"] --> FOLD["Fold case, one character at a time"]
 *   FOLD --> SCAN["Scan left to right for the words"]
 *   SCAN --> WORD{"Whole word?"}
 *   WORD -->|"yes"| EDGE["Keep matches with a clear edge"]
 *   WORD -->|"no"| SPANS["Spans: at and length"]
 *   EDGE --> SPANS
 *   SPANS --> BUILD["replaced: the text with every span swapped"]
 * ```
 */

/**
 * What a person can set on a replace besides the words.
 */
export interface MatchOptions {
  /**
   * Only text in exactly the case typed matches.
   */
  readonly matchCase: boolean;
  /**
   * Only whole words match: the match may not touch a letter, a digit or an underscore.
   */
  readonly wholeWord: boolean;
}

/**
 * One match: where it starts in the text, counted in UTF-16 code units as the board counts them,
 * and how many code units it covers.
 */
export interface Span {
  readonly at: number;
  readonly length: number;
}

/**
 * The longest text a replace reads for its words, in characters.
 */
export const MAX_REPLACE_FIND = 256;

/**
 * The longest replacement, in characters. A text a replacement would make longer than its block
 * holds is left as it is and named, so this is only a bound on what is sent.
 */
export const MAX_REPLACEMENT = 10_000;

/**
 * A character that is part of a word: a letter, a digit, a combining mark or an underscore.
 */
const WORD_CHARACTER = /^[\p{L}\p{N}\p{M}_]$/u;

/**
 * `value` with every character in lower case where lower case is the same length, so the result
 * is as long as `value` and a position in one is a position in the other. A character whose
 * lower case is longer or shorter (a dotted capital I) is kept as it is.
 */
export function foldCase(value: string): string {
  const lower = value.toLowerCase();
  if (lower.length === value.length) return lower;
  let folded = "";
  for (const character of value) {
    const one = character.toLowerCase();
    folded += one.length === character.length ? one : character;
  }
  return folded;
}

/**
 * Whether the code point ending just before `index` in `value` is a word character.
 */
function wordBefore(value: string, index: number): boolean {
  if (index <= 0) return false;
  const low = value.charCodeAt(index - 1);
  const pair = low >= 0xDC00 && low <= 0xDFFF && index >= 2;
  const start = pair && (value.charCodeAt(index - 2) & 0xFC00) === 0xD800 ? index - 2 : index - 1;
  return WORD_CHARACTER.test(value.slice(start, index));
}

/**
 * Whether the code point starting at `index` in `value` is a word character.
 */
function wordAfter(value: string, index: number): boolean {
  if (index >= value.length) return false;
  const code = value.codePointAt(index);
  return code !== undefined && WORD_CHARACTER.test(String.fromCodePoint(code));
}

/**
 * Whether the match at `at` for `length` code units has the clear edges whole word asks for: on
 * each side where the match itself ends in a word character, the character beside it is not one.
 * A match ending in a space or a symbol needs nothing on that side, so `C++ ` still finds `C++`.
 */
function clearEdges(value: string, at: number, length: number): boolean {
  const end = at + length;
  const startsWord = wordAfter(value, at);
  const endsWord = wordBefore(value, end);
  return !(startsWord && wordBefore(value, at)) && !(endsWord && wordAfter(value, end));
}

/**
 * Whether `index` lies inside a surrogate pair of `value`, between its two halves.
 */
function insidePair(value: string, index: number): boolean {
  if (index <= 0 || index >= value.length) return false;
  const before = value.charCodeAt(index - 1);
  const after = value.charCodeAt(index);
  return (before & 0xFC00) === 0xD800 && (after & 0xFC00) === 0xDC00;
}

/**
 * The words as the scan reads them: well formed, and folded unless the case matters. Empty for
 * words that are empty, which match nothing.
 */
export function wordsToFind(find: string, matchCase: boolean): string {
  const words = find.toWellFormed();
  return matchCase ? words : foldCase(words);
}

/**
 * Every match of `words` in `text`, left to right, none overlapping. `words` is read by
 * `wordsToFind` once for all the texts of a replace; an empty one matches nothing. `limit` stops
 * the scan after that many matches.
 */
export function occurrences(
  text: string,
  words: string,
  options: MatchOptions,
  limit: number = Number.MAX_SAFE_INTEGER,
): Span[] {
  const spans: Span[] = [];
  if (words === "" || text.length < words.length) return spans;
  const haystack = options.matchCase ? text : foldCase(text);
  let from = 0;
  while (spans.length < limit) {
    const at = haystack.indexOf(words, from);
    if (at < 0) break;
    const length = words.length;
    // A match that starts or ends inside a surrogate pair is not a whole character: skip on.
    const whole = !insidePair(text, at) && !insidePair(text, at + length);
    if (whole && (!options.wholeWord || clearEdges(text, at, length))) {
      spans.push({ at, length });
      from = at + length;
    } else {
      from = at + 1;
    }
  }
  return spans;
}

/**
 * `text` with each of `spans` (in order, none overlapping) replaced by `replacement`.
 */
export function replaced(text: string, spans: readonly Span[], replacement: string): string {
  let result = "";
  let from = 0;
  for (const span of spans) {
    result += text.slice(from, span.at) + replacement;
    from = span.at + span.length;
  }
  return result + text.slice(from);
}
