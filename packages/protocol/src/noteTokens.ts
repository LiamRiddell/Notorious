/**
 * @module
 * The colors of a note's lines as Solve reads them (ADR-0162): the page asks with the lines on
 * screen in the note being edited, and the note's Solve worker answers with Solve Engine's own
 * token categories for each, the same categories its language service gives any editor. A span
 * is a part of a line and its category, such as `miles` in `3 km to miles` as a unit. A line
 * Solve does not read as an expression (prose, a heading, half of a sum being typed) is answered
 * with no spans, and the editor keeps the colors it already drew for it.
 *
 * ```mermaid
 * flowchart LR
 *   EDITOR["Note editor: the lines on screen"] -->|"solve.tokens: board, note, lines"| CORE["Core"]
 *   CORE --> WORKER["The note's Solve worker"]
 *   WORKER -->|"lines: line, tokens"| CORE
 *   CORE --> EDITOR
 * ```
 */
import { type Infer, list, number, object, text } from "@notorious/validation";
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "./collaboration.ts";
import { MAX_RESULT_LINES } from "./coreBoard.ts";
import { MAX_SUGGEST_LINE } from "./noteSuggestions.ts";

/**
 * The most lines asked about at once: more than an editor shows on the tallest screen.
 */
export const MAX_TOKEN_LINES = 200;

/**
 * The most spans one line is answered with. A line with more is colored up to the last one.
 */
export const MAX_LINE_TOKENS = 1_000;

/**
 * The longest name of a category.
 */
export const MAX_TOKEN_CATEGORY = 32;

/**
 * A category's name: small letters, and dashes between them, as Solve Engine names its
 * categories (`number`, `unit`, `function`) and a Solve package names its own.
 */
const CATEGORY_PATTERN = /^[a-z][a-z-]*$/;

/**
 * A place on a line, from 0 up to the longest line asked about.
 */
const PLACE = number({ min: 0, max: MAX_SUGGEST_LINE, whole: true });

/**
 * One span: the part of the line from `from` up to `to`, and the category Solve reads it as.
 */
export const LINE_TOKEN = object({
  from: PLACE,
  to: PLACE,
  category: text({ min: 1, max: MAX_TOKEN_CATEGORY, pattern: CATEGORY_PATTERN }),
});

/**
 * One span of a line.
 */
export type LineToken = Infer<typeof LINE_TOKEN>;

/**
 * The fields of the answer: for each line asked about, its number and its spans in order. A Solve
 * worker's answer carries them beside its own `type` and `id`.
 */
export const NOTE_TOKENS_FIELDS = Object.freeze({
  lines: list(
    object({
      line: number({ min: 0, max: MAX_RESULT_LINES, whole: true }),
      tokens: list(LINE_TOKEN, { max: MAX_LINE_TOKENS }),
    }),
    { max: MAX_TOKEN_LINES },
  ),
});

/**
 * The spans of the lines asked about.
 */
export const NOTE_TOKENS = object(NOTE_TOKENS_FIELDS);

/**
 * The spans of the lines asked about.
 */
export type NoteTokens = Infer<typeof NOTE_TOKENS>;

/**
 * No spans: the answer for a block Solve does not work out.
 */
export const NO_TOKENS: NoteTokens = Object.freeze({ lines: [] });

/**
 * The fields of what the page asks: on board `board`, in note `note`, the lines `lines`, each
 * its number (from 0) and its text as the editor holds it.
 */
export const TOKENS_REQUEST_FIELDS = Object.freeze({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  note: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  lines: list(
    object({
      line: number({ min: 0, max: MAX_RESULT_LINES, whole: true }),
      text: text({ max: MAX_SUGGEST_LINE }),
    }),
    { max: MAX_TOKEN_LINES },
  ),
});

/**
 * What the page asks.
 */
export const TOKENS_REQUEST = object(TOKENS_REQUEST_FIELDS);

/**
 * What the page asks.
 */
export type TokensRequest = Infer<typeof TOKENS_REQUEST>;
