/**
 * @module
 * A note's colors from Solve's own token categories (ADR-0162). While a note is edited, its
 * editor asks the note's Solve worker, through the core, for the parts of each line on screen and
 * the category Solve Engine reads each as (a number, a unit, a function, a name the note
 * defines), and colors them with the kit's Solve colors. Until the answer for a line's text
 * comes, and for a line Solve does not read as a whole expression (one half typed), the line
 * keeps the colors the kit's own tokenizer gives it, so typing never waits on Solve and a line is
 * never left uncolored. A comment and a label (`Total:`), which Solve leaves out of its parts,
 * keep the kit's colors beside Solve's.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["A line's text"] --> BOOK{"Solve's parts for it?"}
 *   BOOK -->|"yes, some"| SOLVE["Solve's categories, plus the kit's comments and labels"]
 *   BOOK -->|"not yet, or none"| KIT["The kit's tokenizer"]
 *   BOOK -->|"not yet"| ASK["solve.tokens for the lines on screen"]
 *   ASK --> BOOK
 * ```
 */
import { type ColorSpan, kitSpans } from "@notorious/app/plugin";

/**
 * One part of a line as Solve reads it: from `from` up to `to`, and its category.
 */
export interface TokenSpan {
  readonly from: number;
  readonly to: number;
  readonly category: string;
}

/**
 * A line asked about: its number (from 0) and its text as the editor holds it.
 */
export interface AskedLine {
  readonly line: number;
  readonly text: string;
}

/**
 * The parts of each line asked about.
 */
export interface LineTokens {
  readonly lines: readonly { readonly line: number; readonly tokens: readonly TokenSpan[] }[];
}

/**
 * Asks for the parts of `lines` of note `note`.
 */
export type ReadTokens = (note: string, lines: readonly AskedLine[]) => Promise<LineTokens>;

/**
 * The kit's color for each of Solve's categories. A comparison, a bitwise operator and a bracket
 * are drawn as operators, and a date or a color written out as a number, as the kit's tokenizer
 * draws them; a category Solve or a Solve package adds that the kit has no color for is left
 * uncolored.
 */
const KIT_COLORS: ReadonlyMap<string, string> = new Map([
  ["number", "number"],
  ["string", "string"],
  ["keyword", "keyword"],
  ["operator", "operator"],
  ["comparison", "operator"],
  ["bitwise", "operator"],
  ["punctuation", "operator"],
  ["vector", "operator"],
  ["function", "function"],
  ["variable", "variable"],
  ["unit", "unit"],
  ["datetime", "number"],
  ["error", "error"],
]);

/**
 * Solve's category for a color written out (`#ff0000`), in either spelling: the engine names it
 * in British English.
 */
const WRITTEN_COLOR = /^colou?r$/;

/**
 * The kit's color for Solve's category `category`, or null for none.
 */
export function kitColor(category: string): string | null {
  return WRITTEN_COLOR.test(category) ? "number" : KIT_COLORS.get(category) ?? null;
}

/**
 * The kit's categories Solve leaves out of a line's parts, which keep the kit's colors.
 */
const KIT_ONLY: ReadonlySet<string> = new Set(["comment", "label"]);

/**
 * Solve's parts of a line `length` long, with the kit's colors: in order, apart, inside the line
 * and of a category the kit colors; any other part is left uncolored.
 */
export function solveSpans(tokens: readonly TokenSpan[], length: number): ColorSpan[] {
  const spans: ColorSpan[] = [];
  let end = 0;
  for (const { from, to, category } of tokens) {
    const color = kitColor(category);
    if (color === null || from < end || to <= from || to > length) continue;
    spans.push({ from, to, color });
    end = to;
  }
  return spans;
}

/**
 * The parts of `text` to color: Solve's, with the kit's comments and labels where no part of
 * Solve's lies, when Solve gave the line some; otherwise the kit's.
 */
export function lineColors(text: string, tokens: readonly TokenSpan[] | undefined): ColorSpan[] {
  const kit = kitSpans(text);
  const solve = tokens === undefined ? [] : solveSpans(tokens, text.length);
  if (solve.length === 0) return kit;
  const apart = (span: ColorSpan) =>
    solve.every((part) => span.to <= part.from || span.from >= part.to);
  const kept = kit.filter((span) => KIT_ONLY.has(span.color) && apart(span));
  return [...solve, ...kept].sort((one, other) => one.from - other.from);
}

/**
 * The most line texts a book keeps; past it the one kept longest is let go.
 */
export const MAX_BOOK_LINES = 4_096;

/**
 * Solve's parts of the line texts an editor has asked about, by text: a line moved, or typed
 * back to what it was, is colored again without asking.
 */
export class TokenBook {
  readonly #parts = new Map<string, readonly TokenSpan[]>();
  /**
   * The colors worked out for a line text, with the parts of Solve's they were worked out from: a
   * keystroke or an answer draws every line on screen again, and only the lines that changed need
   * their colors worked out (the kit's tokenizer is the cost, #1502).
   */
  readonly #colored = new Map<
    string,
    { readonly tokens: readonly TokenSpan[] | undefined; readonly spans: readonly ColorSpan[] }
  >();

  /**
   * Solve's parts of a line reading `text`, or undefined when it was not asked about.
   */
  get(text: string): readonly TokenSpan[] | undefined {
    return this.#parts.get(text);
  }

  /**
   * The colors of a line reading `text` (`lineColors`) from the parts Solve gave it, worked out once
   * for as long as the parts are the same ones. Never changed by the caller.
   */
  colorsOf(text: string): readonly ColorSpan[] {
    const tokens = this.#parts.get(text);
    const kept = this.#colored.get(text);
    if (kept !== undefined && kept.tokens === tokens) return kept.spans;
    const spans = lineColors(text, tokens);
    this.#colored.delete(text);
    this.#colored.set(text, { tokens, spans });
    const oldest = this.#colored.keys().next();
    if (this.#colored.size > MAX_BOOK_LINES && oldest.done !== true) {
      this.#colored.delete(oldest.value);
    }
    return spans;
  }

  /**
   * Keeps Solve's parts of a line reading `text`.
   */
  set(text: string, tokens: readonly TokenSpan[]): void {
    this.#parts.delete(text);
    this.#parts.set(text, tokens);
    const oldest = this.#parts.keys().next();
    if (this.#parts.size > MAX_BOOK_LINES && oldest.done !== true) this.#parts.delete(oldest.value);
  }

  /**
   * Lets go of the lines whose parts hang on the names the note defines: a line Solve gave no
   * parts, and a lone name, which Solve colors only while the note defines it. They are asked
   * about again once the note's names may have changed.
   */
  forgetNamed(): void {
    for (const [text, tokens] of this.#parts) {
      const lone = tokens.length === 1 && tokens[0]?.category === "variable";
      if (tokens.length === 0 || lone) this.#parts.delete(text);
    }
  }

  get size(): number {
    return this.#parts.size;
  }
}

/**
 * The most lines asked about at once, as the core takes them.
 */
export const MAX_ASKED_LINES = 200;

/**
 * The longest line asked about, as the core takes it; a longer one keeps the kit's colors.
 */
export const MAX_ASKED_TEXT = 2_000;

/**
 * Keeps the parts Solve answered for `wanted` in `book`. A line it gave no answer for keeps the
 * kit's colors until the note's next answer, when it is asked about again.
 */
export function keepParts(book: TokenBook, wanted: readonly AskedLine[], answer: LineTokens): void {
  const parts = new Map(answer.lines.map((line) => [line.line, line.tokens]));
  for (const { line, text } of wanted) book.set(text, parts.get(line) ?? []);
}
