/**
 * @module
 * The Solve worker's messages: `{ type: "solve.evaluate", id, note, text }` works out a note
 * and is answered with `{ type: "solve.result", id, note, lines, total? }`, the note's Total
 * there when it has one (ADR-0163),
 * `{ type: "solve.rates", id, rates, allowed }` hands the worker the exchange rates the core
 * keeps (ADR-0073), answered with `{ type: "solve.rates.set", id }`, and
 * `{ type: "solve.suggest", id, note, line, text, at }` asks for the words offered at the caret
 * on a line of a note (ADR-0161), answered with `{ type: "solve.suggestions", id, from, words }`,
 * and `{ type: "solve.tokens", id, note, lines }` asks for the category of each part of some of
 * a note's lines (ADR-0162), answered with `{ type: "solve.tokens.read", id, lines }`. Each note
 * keeps its own
 * engine on the worker it is sent to, so the engine stays warm between keystrokes
 * (docs/architecture/engineering.md, "Our own Solve pool"); the least recently used engines
 * are let go past MAX_ENGINES.
 */
import type { ExpressionEngine } from "solve-engine";
import {
  errorReply,
  MAX_RESULT_LINES,
  MAX_SUGGEST_LINE,
  MAX_TOKEN_LINES,
  type NoteSuggestions,
  type NoteTokens,
} from "@notorious/protocol";
import {
  boolean,
  check,
  list,
  literal,
  nullable,
  number,
  object,
  optional,
  ownField,
  text,
} from "@notorious/validation";
import {
  makeEngine,
  MAX_NOTE_TEXT,
  type NoteLine,
  type NoteWorkedOut,
  parseNote,
  shownLines,
} from "./evaluate.ts";
import { EXCHANGE_RATES, readExchangeRates } from "./exchangeRates.ts";
import { RateBook } from "./rateBook.ts";
import { NoteLanguage } from "./noteLanguage.ts";
import { noteTotal } from "./noteTotal.ts";

/**
 * A request id: a whole number from 0 to 2^53 - 1, chosen by the core.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * The worker's one message: work out the note `note`, whose text is `text`.
 */
const SOLVE_EVALUATE = object({
  type: literal("solve.evaluate"),
  id: REQUEST_ID,
  note: text({ max: 128, min: 1 }),
  text: text({ max: MAX_NOTE_TEXT }),
});

/**
 * The worker's other message: work out every later note with these rates, or with none.
 */
const SOLVE_RATES = object({
  type: literal("solve.rates"),
  id: REQUEST_ID,
  rates: nullable(EXCHANGE_RATES),
  allowed: boolean(),
  unavailable: optional(boolean()),
});

/**
 * The worker's question about a line being typed: the words offered at `at` on line `line` of
 * note `note`, the line reading `text`.
 */
const SOLVE_SUGGEST = object({
  type: literal("solve.suggest"),
  id: REQUEST_ID,
  note: text({ max: 128, min: 1 }),
  line: number({ min: 0, max: MAX_RESULT_LINES, whole: true }),
  text: text({ max: MAX_SUGGEST_LINE }),
  at: number({ min: 0, max: MAX_SUGGEST_LINE, whole: true }),
});

/**
 * The worker's question about the lines on screen: the category of each part of `lines` of note
 * `note`.
 */
const SOLVE_TOKENS = object({
  type: literal("solve.tokens"),
  id: REQUEST_ID,
  note: text({ max: 128, min: 1 }),
  lines: list(
    object({
      line: number({ min: 0, max: MAX_RESULT_LINES, whole: true }),
      text: text({ max: MAX_SUGGEST_LINE }),
    }),
    { max: MAX_TOKEN_LINES },
  ),
});

/**
 * How many notes keep a warm engine on one worker.
 */
export const MAX_ENGINES = 64;

/**
 * What the worker answers.
 */
export type SolveReply =
  | {
    readonly type: "solve.result";
    readonly id: number;
    readonly note: string;
    readonly lines: readonly NoteLine[];
    readonly total?: string;
  }
  | { readonly type: "solve.rates.set"; readonly id: number }
  | ({ readonly type: "solve.suggestions"; readonly id: number } & NoteSuggestions)
  | ({ readonly type: "solve.tokens.read"; readonly id: number } & NoteTokens)
  | ReturnType<typeof errorReply>;

/**
 * One worker's engines, by note, most recently used last, and the exchange rates they all
 * convert money with.
 */
export class EngineCache {
  readonly #engines = new Map<string, ExpressionEngine>();
  /**
   * The text each note with a warm engine was last worked out with, which its names are read
   * from when a word is typed in it.
   */
  readonly #texts = new Map<string, string>();
  /**
   * The rates the core last sent this worker.
   */
  readonly rates: RateBook = new RateBook();
  /**
   * The words offered as a word is typed (ADR-0161) and the parts of lines colored (ADR-0162).
   */
  readonly language: NoteLanguage = new NoteLanguage();

  /**
   * The note's engine, made on first use.
   */
  for(note: string): ExpressionEngine {
    let engine = this.#engines.get(note);
    if (engine !== undefined) {
      this.#engines.delete(note);
    } else {
      engine = makeEngine();
    }
    this.#engines.set(note, engine);
    // Past the limit, the engine used longest ago is cleared and let go.
    const oldest = this.#engines.entries().next();
    if (this.#engines.size > MAX_ENGINES && oldest.done !== true) {
      const [note, engineOfOldest] = oldest.value;
      engineOfOldest.clear();
      this.#engines.delete(note);
      this.#texts.delete(note);
    }
    return engine;
  }

  /**
   * Works out `text` as note `note`, on the note's warm engine: its lines' results and its
   * Total, when it has one. Keeps the text.
   */
  work(note: string, text: string, now: number = Date.now()): NoteWorkedOut {
    const engine = this.for(note);
    const { parsed, state } = parseNote(engine, text, this.rates);
    const lines = shownLines(parsed, state, now);
    const total = noteTotal(engine, parsed, state, now);
    this.#texts.set(note, text);
    return total === null ? { lines } : { lines, total };
  }

  /**
   * The text note `note` was last worked out with here; empty when it has no warm engine.
   */
  textOf(note: string): string {
    return this.#texts.get(note) ?? "";
  }

  get size(): number {
    return this.#engines.size;
  }
}

/**
 * Offers a message to the Solve worker: answers false when it is not one of its own.
 */
export function handleSolveMessage(
  cache: EngineCache,
  data: unknown,
  post: (reply: SolveReply) => void,
): boolean {
  const type = ownField(data, "type");
  if (type === "solve.rates") {
    takeRates(cache, data, post);
    return true;
  }
  if (type === "solve.suggest") {
    suggest(cache, data, post);
    return true;
  }
  if (type === "solve.tokens") {
    readTokens(cache, data, post);
    return true;
  }
  if (type !== "solve.evaluate") return false;
  const request = check(REQUEST_ID, ownField(data, "id"));
  const message = check(SOLVE_EVALUATE, data, "solve.evaluate");
  if (!message.ok) {
    const { path, message: problem } = message.problem;
    post(errorReply(request.ok ? request.value : null, "invalid_message", `${path}: ${problem}`));
    return true;
  }
  const { id, note, text } = message.value;
  try {
    post({ type: "solve.result", id, note, ...cache.work(note, text) });
  } catch (error) {
    // The engine is meant never to throw on a whole document; if it does, the note shows none.
    post(errorReply(id, "handler_failed", error instanceof Error ? error.message : "Solve failed"));
  }
  return true;
}

/**
 * Takes the exchange rates the core sent, or refuses a message that is not readable rates;
 * refused rates leave the worker's rates as they were.
 */
function takeRates(cache: EngineCache, data: unknown, post: (reply: SolveReply) => void): void {
  const request = check(REQUEST_ID, ownField(data, "id"));
  const message = check(SOLVE_RATES, data, "solve.rates");
  if (!message.ok) {
    const { path, message: problem } = message.problem;
    post(errorReply(request.ok ? request.value : null, "invalid_message", `${path}: ${problem}`));
    return;
  }
  const { id, rates, allowed, unavailable } = message.value;
  // The schema reads the shape; a set dated in the future is refused here as in the core.
  const checked = rates === null ? null : readExchangeRates(rates, Date.now());
  if (rates !== null && checked === null) {
    post(errorReply(id, "invalid_message", "solve.rates.rates: dated in the future"));
    return;
  }
  cache.rates.set({ rates: checked, allowed, ...(unavailable === true ? { unavailable } : {}) });
  post({ type: "solve.rates.set", id });
}

/**
 * Answers the words offered at the caret, or refuses a message that is not a readable question.
 * The note's names are read from the text it was last worked out with here.
 */
function suggest(cache: EngineCache, data: unknown, post: (reply: SolveReply) => void): void {
  const request = check(REQUEST_ID, ownField(data, "id"));
  const message = check(SOLVE_SUGGEST, data, "solve.suggest");
  if (!message.ok) {
    const { path, message: problem } = message.problem;
    post(errorReply(request.ok ? request.value : null, "invalid_message", `${path}: ${problem}`));
    return;
  }
  const { id, note, line, text, at } = message.value;
  try {
    const offered = cache.language.suggest(cache.textOf(note), line, text, at);
    post({ type: "solve.suggestions", id, ...offered });
  } catch (error) {
    // The language service is meant never to throw; if it does, nothing is offered.
    post(errorReply(id, "handler_failed", error instanceof Error ? error.message : "Solve failed"));
  }
}

/**
 * Answers the category of each part of the lines asked about, or refuses a message that is not a
 * readable question. A lone word is colored when the text the note was last worked out with here
 * names it.
 */
function readTokens(cache: EngineCache, data: unknown, post: (reply: SolveReply) => void): void {
  const request = check(REQUEST_ID, ownField(data, "id"));
  const message = check(SOLVE_TOKENS, data, "solve.tokens");
  if (!message.ok) {
    const { path, message: problem } = message.problem;
    post(errorReply(request.ok ? request.value : null, "invalid_message", `${path}: ${problem}`));
    return;
  }
  const { id, note, lines } = message.value;
  try {
    post({ type: "solve.tokens.read", id, ...cache.language.tokens(cache.textOf(note), lines) });
  } catch (error) {
    // The language service is meant never to throw; if it does, the lines keep their colors.
    post(errorReply(id, "handler_failed", error instanceof Error ? error.message : "Solve failed"));
  }
}
