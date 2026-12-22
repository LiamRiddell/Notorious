/**
 * @module
 * What a note's editor asks Solve about the language of a note, worked out on the note's Solve
 * worker with Solve Engine's own language service: the words offered as a word is typed
 * (ADR-0161), and the category of each part of a line, which the editor colors it by (ADR-0162).
 * A word is offered only when the engine reads it: its functions, its units, its other words,
 * and the names the note defines on the lines above the caret. A name is read from a line with
 * the engine's own lexer: a line that starts with a name and then `=`, `+=` or `-=` defines that
 * name, which may be of several words (`flight cost = 3 km`), and one that starts with a word,
 * its brackets and then `=` defines a function of that name. A line's parts are colored only
 * when the whole line reads as an expression, so prose is never colored as if it were a sum, and
 * a lone word only when the note names it.
 *
 * Each worker keeps one engine for this, apart from the notes' warm engines, since what Solve
 * reads does not depend on the note, and the names come from the note's own text.
 */
import type { ExpressionEngine } from "solve-engine";
import { type CompletionItem, LanguageService } from "solve-engine/language";
import {
  type LineToken,
  MAX_LINE_TOKENS,
  MAX_SUGGEST_LINE,
  MAX_SUGGESTION_TEXT,
  MAX_SUGGESTIONS,
  NO_SUGGESTIONS,
  type NoteSuggestion,
  type NoteSuggestions,
  type NoteTokens,
  type SuggestionKind,
} from "@notorious/protocol";
import { makeEngine } from "./evaluate.ts";

/**
 * The end of a word: letters, digits and underscores, as Solve's names are spelled.
 */
const WORD_END = /[\p{L}\p{N}_]+$/u;

/**
 * The caret `at` on `text` as a place on it: one past the end is at the end, one before the
 * start or not a number at the start, and a fraction at the whole place before it.
 */
export function caretOf(text: string, at: number): number {
  return Number.isNaN(at) ? 0 : Math.min(Math.max(0, Math.floor(at)), text.length);
}

/**
 * Where the word that ends at the caret `at` on `text` starts; the caret when no word ends there.
 */
export function wordStart(text: string, at: number): number {
  const caret = caretOf(text, at);
  const word = WORD_END.exec(text.slice(0, caret));
  return word === null ? caret : caret - word[0].length;
}

/**
 * A token as the engine's lexer gives it.
 */
interface LexedToken {
  readonly type: unknown;
  readonly value: unknown;
}

/**
 * The token types that make the word before them a name the line defines.
 */
const ASSIGNS: ReadonlySet<unknown> = new Set(["EQUALS", "PLUS_EQUALS", "MINUS_EQUALS"]);

/**
 * The name a line defines, from its tokens: `name = ...`, `name += ...` and `name -= ...` define
 * a name, `name(x, y) = ...` a function; any other line defines none.
 */
export function definedName(tokens: readonly LexedToken[]): string | null {
  const [first, second] = tokens;
  if (first?.type !== "IDENT" || typeof first.value !== "string") return null;
  if (ASSIGNS.has(second?.type)) return first.value;
  if (second?.type !== "LPAREN") return null;
  // A function: the brackets close, and `=` follows them.
  const closes = tokens.findIndex((token) => token.type === "RPAREN");
  return closes > 1 && tokens[closes + 1]?.type === "EQUALS" ? first.value : null;
}

/**
 * The kind of word a category of the engine's is offered as.
 */
export function kindOf(category: string): SuggestionKind {
  if (category === "variable") return "name";
  if (category === "function" || category === "unit") return category;
  return "keyword";
}

/**
 * The engine's detail as the person reads it: `dataRate` is "data rate", and the engine's
 * British spelling of "color" is written as the interface is, in American English.
 */
export function readableDetail(detail: string | undefined): string | undefined {
  if (detail === undefined || detail.length === 0) return undefined;
  const words = detail.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.replace(/colou?r/g, "color").slice(0, MAX_SUGGESTION_TEXT);
}

/**
 * The words offered from the engine's completions for the word `prefix`: the note's names
 * first, then the rest in the engine's order; each once, none that is the word already typed,
 * and none that does not start with it.
 */
export function offered(items: readonly CompletionItem[], prefix: string): NoteSuggestion[] {
  const typed = prefix.toLowerCase();
  const seen = new Set<string>();
  const words: NoteSuggestion[] = [];
  for (const item of items) {
    const label = item.label;
    if (label.length === 0 || label.length > MAX_SUGGESTION_TEXT || label === prefix) continue;
    if (!label.toLowerCase().startsWith(typed) || seen.has(label)) continue;
    seen.add(label);
    const detail = readableDetail(item.detail);
    words.push({ label, kind: kindOf(item.category), ...(detail === undefined ? {} : { detail }) });
  }
  const names = words.filter((word) => word.kind === "name");
  return [...names, ...words.filter((word) => word.kind !== "name")].slice(0, MAX_SUGGESTIONS);
}

/**
 * A category's name as the page reads it: small letters, and dashes between them.
 */
const CATEGORY = /^[a-z][a-z-]{0,31}$/;

/**
 * The spans the page is answered with from the engine's: each a part of the line, in order, with
 * a category the page can read; at most MAX_LINE_TOKENS.
 */
export function readableTokens(
  spans: readonly { readonly from: number; readonly to: number; readonly category: string }[],
  length: number,
): LineToken[] {
  const tokens: LineToken[] = [];
  let end = 0;
  for (const { from, to, category } of spans) {
    // A span out of order, empty, past the line or of an unreadable category is left uncolored.
    if (from < end || to <= from || to > length || !CATEGORY.test(category)) continue;
    tokens.push({ from, to, category });
    end = to;
    if (tokens.length === MAX_LINE_TOKENS) break;
  }
  return tokens;
}

/**
 * How many lines' spans the language service keeps. It keeps a line's spans by its number until
 * the line's text changes, for any note, so the numbers are folded onto this many slots: a slot
 * holding another line's text is worked out again, and a page asking about line after line of a
 * long note never makes it keep more than this many.
 */
export const TOKEN_CACHE_LINES = 4_096;

/**
 * The number the language service keeps line `line` (from 0) under: from 1, as Solve numbers
 * lines, and at most TOKEN_CACHE_LINES.
 */
export function cacheSlot(line: number): number {
  return (line % TOKEN_CACHE_LINES) + 1;
}

/**
 * The names each line of one text defines, read once for each text.
 */
interface ReadNames {
  readonly text: string;
  readonly names: readonly (string | null)[];
}

/**
 * One worker's suggestions: an engine for the words Solve reads, and the names of the notes it
 * was last asked about.
 */
export class NoteLanguage {
  #engine: ExpressionEngine | null = null;
  #service: LanguageService | null = null;
  #read: ReadNames = { text: "", names: [] };
  /**
   * The names the next completion offers, set for each request.
   */
  #names: readonly string[] = [];

  /**
   * The engine and its language service, made on first use.
   */
  #serviceOf(): { engine: ExpressionEngine; service: LanguageService } {
    const engine = this.#engine ?? makeEngine();
    this.#engine = engine;
    this.#service ??= new LanguageService(engine, { variableNameSource: () => this.#names });
    return { engine, service: this.#service };
  }

  /**
   * The names `text` defines on the lines before line `line` (from 0), the nearest last.
   */
  namesAbove(text: string, line: number): string[] {
    const { engine } = this.#serviceOf();
    if (this.#read.text !== text) {
      const names = text.split(/\r?\n/).map((source) =>
        source.length > MAX_SUGGEST_LINE
          ? null
          : definedName(engine.tokenizeForClassification(source))
      );
      this.#read = { text, names };
    }
    const above = this.#read.names.slice(0, Math.max(0, line));
    return [...new Set(above.filter((name) => name !== null))];
  }

  /**
   * The words offered at `at` on line `line` of a note whose text was last `note`, the line now
   * reading `lineText`.
   */
  suggest(note: string, line: number, lineText: string, at: number): NoteSuggestions {
    if (lineText.length > MAX_SUGGEST_LINE) return NO_SUGGESTIONS;
    const from = wordStart(lineText, at);
    const caret = caretOf(lineText, at);
    if (from === caret) return { from, words: [] };
    this.#names = this.namesAbove(note, line);
    const { service } = this.#serviceOf();
    const items = service.getCompletions(lineText, caret);
    return { from, words: offered(items, lineText.slice(from, caret)) };
  }

  /**
   * The spans of each of `lines` (each its number from 0 and its text now) of a note whose text
   * was last `note`. A lone word is colored when the note names it anywhere.
   */
  tokens(
    note: string,
    lines: readonly { readonly line: number; readonly text: string }[],
  ): NoteTokens {
    this.#names = this.namesAbove(note, Number.MAX_SAFE_INTEGER);
    const { service } = this.#serviceOf();
    return {
      lines: lines.map(({ line, text }) => ({
        line,
        tokens: text.length > MAX_SUGGEST_LINE
          ? []
          : readableTokens(service.getSemanticTokens(text, cacheSlot(line)), text.length),
      })),
    };
  }
}
