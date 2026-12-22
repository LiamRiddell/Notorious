/**
 * @module
 * The harness's stand-in for the core's `solve.suggest` (ADR-0161): a short list of Solve's
 * words and the names a note defines on the lines above the caret, offered for the word being
 * typed as the note's Solve worker offers them, names first. The stories check the editor's list,
 * not the engine's vocabulary, which the Solve worker's own tests cover.
 */
import type { Suggestion, Suggestions } from "../../packages/app/src/blocks/note/suggestWords.ts";

/**
 * Asks for the words offered at `at` on line `line` (from 0) of note `note`, the line reading
 * `text`, as the core's `solve.suggest` answers.
 */
export type SuggestWords = (
  note: string,
  line: number,
  text: string,
  at: number,
) => Promise<Suggestions>;

/**
 * The few of Solve's words the stand-in knows.
 */
const VOCABULARY: readonly Suggestion[] = [
  { label: "floor", kind: "function" },
  { label: "sqrt", kind: "function" },
  { label: "kilobyte", kind: "unit", detail: "data" },
  { label: "kilogram", kind: "unit", detail: "mass" },
  { label: "kilometer", kind: "unit", detail: "length" },
  { label: "hour", kind: "unit", detail: "time" },
  { label: "hours", kind: "unit", detail: "time" },
];

/**
 * A line that defines a name: the name, then `=`, `+=` or `-=`.
 */
const DEFINES = /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*[+-]?=(?!=)/u;

/**
 * The end of a word: letters, digits and underscores.
 */
const WORD_END = /[\p{L}\p{N}_]+$/u;

/**
 * The names `text` defines on the lines before line `line`.
 */
export function namesAbove(text: string, line: number): Suggestion[] {
  const names = text.split(/\r?\n/).slice(0, Math.max(0, line)).flatMap(
    (source) => {
      const name = DEFINES.exec(source)?.[1];
      return name === undefined ? [] : [name];
    },
  );
  return [...new Set(names)].map((label) => ({ label, kind: "name" }));
}

/**
 * The stand-in, reading each note's text with `textOf`.
 */
export function fakeSuggestWords(
  textOf: (note: string) => string | undefined,
): SuggestWords {
  return (note, line, text, at) => {
    const before = text.slice(0, at);
    const word = WORD_END.exec(before)?.[0] ?? "";
    const from = before.length - word.length;
    if (word.length === 0) return Promise.resolve({ from, words: [] });
    const typed = word.toLowerCase();
    const words = [...namesAbove(textOf(note) ?? "", line), ...VOCABULARY]
      .filter((each) => each.label !== word && each.label.toLowerCase().startsWith(typed));
    return Promise.resolve({ from, words });
  };
}
