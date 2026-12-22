/**
 * @module
 * The words a note's editor offers as a word is typed (ADR-0161), as the list under the caret
 * (`suggestList.ts`, a part of the second script) shows them. The list asks the function it is
 * given; the Solve plugin hands it one that asks the note's Solve worker through the core
 * (`@notorious/plugin-solve`, #1544), and a note edited with the plugin off offers nothing.
 */

/**
 * One word offered: the word, its kind (a name the note defines, a function, a unit, or another
 * word Solve reads), and a few words more where Solve says them, such as a unit's measure.
 */
export interface Suggestion {
  readonly label: string;
  readonly kind: "name" | "function" | "unit" | "keyword";
  readonly detail?: string;
}

/**
 * The words offered for the word before the caret, and where on the line that word starts.
 */
export interface Suggestions {
  readonly from: number;
  readonly words: readonly Suggestion[];
}

/**
 * Asks for the words offered at `at` on line `line` (from 0) of the note, the line reading
 * `text`.
 */
export type AskWords = (line: number, text: string, at: number) => Promise<Suggestions>;
