/**
 * @module
 * Splitting text into the words the index keeps (ADR-0145). Text is cleaned of invisible format
 * characters (zero-width spaces, direction overrides), split into words with the runtime's
 * `Intl.Segmenter`, which handles languages written without spaces, and each word normalized:
 * Unicode NFKC, lower case, and accents folded off Latin, Greek and Cyrillic letters, so `Café`
 * and `cafe` are one word. Marks that are part of a letter in other scripts (Devanagari vowel
 * signs, Thai tone marks) are kept, since dropping them changes the word.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["Block text"] --> CLEAN["Drop format characters"]
 *   CLEAN --> SPLIT["Intl.Segmenter<br/>word-like pieces"]
 *   SPLIT --> NORMAL["NFKC, lower case,<br/>accents folded"]
 *   NORMAL --> WORDS["Words, at most 64 units each"]
 * ```
 */
import { MAX_SEARCH_QUERY_WORDS } from "@notorious/protocol";

/**
 * The longest word kept, in UTF-16 code units. A longer run of letters (a hash, a pasted key)
 * is cut to this length, so it still matches by its start.
 */
export const MAX_WORD_LENGTH = 64;

/**
 * The most text read from one block, in UTF-16 code units. Text past it is not searched.
 */
export const MAX_INDEXED_TEXT = 1_000_000;

/**
 * The longest query read, in UTF-16 code units, as Find's field caps it.
 */
export const MAX_QUERY_LENGTH = 256;

/**
 * The most words a query is split into. Words past it are dropped.
 */
export const MAX_QUERY_WORDS = MAX_SEARCH_QUERY_WORDS;

/**
 * Invisible format characters: zero-width spaces and joiners, direction marks and overrides,
 * the byte order mark and soft hyphens. They are dropped before splitting, so `t1` with a
 * zero-width space inside is the word `t1`, and a direction override cannot hide in a word.
 */
const FORMAT_CHARACTERS = /\p{Cf}/gu;

/**
 * Combining marks.
 */
const MARK = /\p{M}/u;

/**
 * The scripts whose accents are folded off.
 */
const FOLDED_SCRIPT = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;

/**
 * Text of printable ASCII characters only.
 */
const ASCII = /^[ -~]*$/;

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "word" });

/**
 * `word` normalized as the index keeps it: NFKC, lower case, accents folded off Latin, Greek and
 * Cyrillic letters, cut to `MAX_WORD_LENGTH`.
 */
export function normalizeWord(word: string): string {
  // Plain ASCII has nothing to compose or fold: lower case is the whole of it.
  if (ASCII.test(word)) {
    const lower = word.toLowerCase();
    return lower.length > MAX_WORD_LENGTH ? lower.slice(0, MAX_WORD_LENGTH) : lower;
  }
  const lower = word.normalize("NFKC").toLowerCase().normalize("NFD");
  let out = "";
  let base = "";
  for (const character of lower) {
    // A mark after a letter of a folded script is an accent and goes; any other mark stays.
    if (MARK.test(character) && FOLDED_SCRIPT.test(base)) continue;
    if (!MARK.test(character)) base = character;
    out += character;
  }
  const folded = out.normalize("NFC");
  return folded.length > MAX_WORD_LENGTH ? cutWord(folded) : folded;
}

/**
 * `word` cut to `MAX_WORD_LENGTH` code units without splitting a surrogate pair.
 */
function cutWord(word: string): string {
  const end = MAX_WORD_LENGTH;
  const last = word.charCodeAt(end - 1);
  // A high surrogate at the cut would leave half a character.
  return last >= 0xd800 && last <= 0xdbff ? word.slice(0, end - 1) : word.slice(0, end);
}

/**
 * The words of `text`, normalized, in order, repeats kept. Only the first `MAX_INDEXED_TEXT`
 * code units are read.
 */
export function splitWords(text: string): string[] {
  const clean = text.slice(0, MAX_INDEXED_TEXT).replace(FORMAT_CHARACTERS, "");
  const words: string[] = [];
  for (const segment of SEGMENTER.segment(clean)) {
    if (segment.isWordLike !== true) continue;
    const word = normalizeWord(segment.segment);
    if (word.length > 0) words.push(word);
  }
  return words;
}

/**
 * The words of a query: its first `MAX_QUERY_LENGTH` code units split as block text is, at most
 * `MAX_QUERY_WORDS` of them, repeats dropped. `typing` says whether the query ended inside its last
 * word (no space after it), which is the word still being typed and so matched as a prefix.
 */
export function splitQuery(query: string): { words: string[]; typing: boolean } {
  const cut = query.slice(0, MAX_QUERY_LENGTH);
  const words = [...new Set(splitWords(cut))].slice(0, MAX_QUERY_WORDS);
  const typing = words.length > 0 && !/[\s\p{P}]$/u.test(cut);
  return { words, typing };
}
