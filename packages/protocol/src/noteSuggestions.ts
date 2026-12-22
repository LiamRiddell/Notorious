/**
 * @module
 * The names and units a note's editor offers as a word is typed (ADR-0161): the page asks with
 * the line being typed and where the caret is on it, and the note's Solve worker answers with
 * the words Solve knows that start with the one being typed. A word is one of four kinds: a
 * name the note defines on a line above (`flights = 2 * 640 GBP`), one of Solve's functions, a
 * unit, or another word Solve reads (a keyword, an operator spelled out, a constant).
 *
 * ```mermaid
 * flowchart LR
 *   EDITOR["Note editor: fl|"] -->|"solve.suggest: board, note, line, text, at"| CORE["Core"]
 *   CORE --> WORKER["The note's Solve worker"]
 *   WORKER -->|"from, words"| CORE
 *   CORE --> EDITOR
 * ```
 */
import {
  type Infer,
  list,
  number,
  object,
  oneOf,
  optional,
  refine,
  text,
} from "@notorious/validation";
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "./collaboration.ts";
import { MAX_RESULT_LINES } from "./coreBoard.ts";
import { isHiddenCharacter } from "./hiddenCharacters.ts";

/**
 * The most words offered at once: more than a list shows without scrolling, few enough to read.
 */
export const MAX_SUGGESTIONS = 50;

/**
 * The longest line a suggestion is asked for. A longer line is still a line of the note, but no
 * word in it is offered anything.
 */
export const MAX_SUGGEST_LINE = 2_000;

/**
 * The longest word offered, and the longest detail beside it.
 */
export const MAX_SUGGESTION_TEXT = 64;

/**
 * Whether a word offered is one line of printing characters: no line break, tab or other control
 * character, and none of the invisible ones (a zero width space or joiner, a direction mark or
 * override, a byte order mark, a soft hyphen), so what the list shows is what goes in.
 */
export function printableLine(word: string): boolean {
  // The shared hidden set holds every one of these, C1 controls and soft hyphens included.
  return Array.from(word).every((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * The kinds of word offered: a name the note defines, a function, a unit, or another word Solve
 * reads.
 */
export const SUGGESTION_KINDS = ["name", "function", "unit", "keyword"] as const;

/**
 * A kind of word offered.
 */
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

/**
 * One word offered: the word, its kind, and a few words more where Solve says them (a unit's
 * measure, such as "length").
 */
export const NOTE_SUGGESTION = object({
  label: refine(
    text({ max: MAX_SUGGESTION_TEXT, min: 1 }),
    printableLine,
    "must be one line of printing characters",
  ),
  kind: oneOf(SUGGESTION_KINDS),
  detail: optional(text({ max: MAX_SUGGESTION_TEXT })),
});

/**
 * One word offered.
 */
export type NoteSuggestion = Infer<typeof NOTE_SUGGESTION>;

/**
 * The fields of the words offered for the word before the caret: `from` is where that word
 * starts on the line, which the chosen word replaces up to the caret. A Solve worker's answer
 * carries them beside its own `type` and `id`.
 */
export const NOTE_SUGGESTIONS_FIELDS = Object.freeze({
  from: number({ min: 0, max: MAX_SUGGEST_LINE, whole: true }),
  words: list(NOTE_SUGGESTION, { max: MAX_SUGGESTIONS }),
});

/**
 * The words offered for the word before the caret, as the page is answered.
 */
export const NOTE_SUGGESTIONS = object(NOTE_SUGGESTIONS_FIELDS);

/**
 * The words offered for the word before the caret.
 */
export type NoteSuggestions = Infer<typeof NOTE_SUGGESTIONS>;

/**
 * Nothing offered: the answer for a caret after no word, or a note Solve does not work out.
 */
export const NO_SUGGESTIONS: NoteSuggestions = Object.freeze({ from: 0, words: [] });

/**
 * The fields of what the page asks: on board `board`, in note `note`, line `line` (from 0) reads
 * `text` and the caret is `at` characters into it.
 */
export const SUGGEST_REQUEST_FIELDS = Object.freeze({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  note: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  line: number({ min: 0, max: MAX_RESULT_LINES, whole: true }),
  text: text({ max: MAX_SUGGEST_LINE }),
  at: number({ min: 0, max: MAX_SUGGEST_LINE, whole: true }),
});

/**
 * What the page asks.
 */
export const SUGGEST_REQUEST = object(SUGGEST_REQUEST_FIELDS);

/**
 * What the page asks.
 */
export type SuggestRequest = Infer<typeof SUGGEST_REQUEST>;
