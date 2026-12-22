/**
 * @module
 * Solve's parts of the lines of notes at rest on a board, which their cards are colored by
 * (ADR-0164), as a note being edited is (ADR-0162). Each card says which of its expression lines
 * it draws; the board's one `RestingParts` (`solveNotes.ts` keeps one for each board's call) asks
 * each note's Solve worker, through the core, about
 * the lines it has no parts for, a short while later and in one question per note, so a board
 * opening or a pan bringing many cards on screen asks once for each, and a card that left the
 * screen before the question went is not asked about. Until the answer comes, and for a line
 * Solve gives no parts, a card keeps the kit's colors, so a card never waits on Solve.
 *
 * ```mermaid
 * flowchart LR
 *   CARD["A card on screen"] -->|"want: lines with no parts"| WAIT["Waiting, by note"]
 *   WAIT -->|"a short while later, one question a note"| CORE["solve.tokens"]
 *   CORE --> BOOK["The note's book of parts"]
 *   BOOK -->|"tells the note's cards"| CARD
 *   RESULTS["New results for the note"] -->|"forgetNamed"| BOOK
 * ```
 */
import { fallbackWhenExpected, FormatError, IOError } from "@notorious/validation/errors";
import {
  type AskedLine,
  keepParts,
  type LineTokens,
  MAX_ASKED_LINES,
  MAX_ASKED_TEXT,
  type ReadTokens,
  TokenBook,
  type TokenSpan,
} from "./solveTokens.ts";

/**
 * The most notes whose parts are kept; past it the note asked about longest ago is let go.
 */
export const MAX_RESTING_NOTES = 512;

/**
 * How long the lines cards want wait before they are asked about, so the cards coming on screen
 * together are asked about together.
 */
export const ASK_DELAY_MS = 50;

/**
 * Runs `run` once, later.
 */
export type Later = (run: () => void) => void;

/**
 * Solve's parts of the lines of the notes at rest on one board.
 */
export class RestingParts {
  readonly #read: ReadTokens;
  readonly #later: Later;
  readonly #books = new Map<string, TokenBook>();
  readonly #asking = new Map<string, Set<string>>();
  readonly #wanted = new Map<string, Map<string, AskedLine>>();
  readonly #listeners = new Map<string, Set<() => void>>();
  #waiting = false;

  /**
   * Asks with `read`; the lines wanted are asked about when `later` runs its function.
   */
  constructor(read: ReadTokens, later: Later = (run) => void setTimeout(run, ASK_DELAY_MS)) {
    this.#read = read;
    this.#later = later;
  }

  /**
   * Solve's parts of a line of note `note` reading `text`, or undefined when it was not asked
   * about yet.
   */
  parts(note: string, text: string): readonly TokenSpan[] | undefined {
    return this.#books.get(note)?.get(text);
  }

  /**
   * Wants the parts of `lines` of note `note`: those with none yet, not being asked about and no
   * longer than the core takes, are asked about soon.
   */
  want(note: string, lines: readonly AskedLine[]): void {
    const book = this.#books.get(note);
    const asking = this.#asking.get(note);
    const wanted = this.#wanted.get(note) ?? new Map<string, AskedLine>();
    for (const line of lines) {
      if (line.text.length > MAX_ASKED_TEXT || book?.get(line.text) !== undefined) continue;
      if (asking?.has(line.text) === true || wanted.has(line.text)) continue;
      wanted.set(line.text, line);
    }
    if (wanted.size === 0) return;
    this.#wanted.set(note, wanted);
    if (this.#waiting) return;
    this.#waiting = true;
    this.#later(() => this.#ask());
  }

  /**
   * Lets go of the parts of note `note` that hang on the names it defines, once it has new
   * results: they are asked about again when its cards want them.
   */
  forgetNamed(note: string): void {
    this.#books.get(note)?.forgetNamed();
  }

  /**
   * Calls `listener` whenever parts of note `note` come; answers the function that stops it. A
   * note with no listener left is not asked about.
   */
  subscribe(note: string, listener: () => void): () => void {
    const listeners = this.#listeners.get(note) ?? new Set<() => void>();
    listeners.add(listener);
    this.#listeners.set(note, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      this.#listeners.delete(note);
      this.#wanted.delete(note);
    };
  }

  /**
   * How many notes have parts kept.
   */
  get notes(): number {
    return this.#books.size;
  }

  /**
   * Asks about every line wanted, at most MAX_ASKED_LINES a question, for the notes a card still
   * shows.
   */
  #ask(): void {
    this.#waiting = false;
    const wanted = [...this.#wanted];
    this.#wanted.clear();
    for (const [note, lines] of wanted) {
      if (!this.#listeners.has(note)) continue;
      const all = [...lines.values()];
      for (let start = 0; start < all.length; start += MAX_ASKED_LINES) {
        this.#askNote(note, all.slice(start, start + MAX_ASKED_LINES));
      }
    }
  }

  /**
   * Asks about `lines` of note `note`, keeps the answer and tells the note's cards. A question
   * that fails keeps each line with no parts, so it keeps the kit's colors.
   */
  #askNote(note: string, lines: readonly AskedLine[]): void {
    const asking = this.#asking.get(note) ?? new Set<string>();
    this.#asking.set(note, asking);
    for (const { text } of lines) asking.add(text);
    const settle = (answer: LineTokens) => {
      for (const { text } of lines) asking.delete(text);
      if (asking.size === 0) this.#asking.delete(note);
      keepParts(this.#book(note), lines, answer);
      for (const listener of this.#listeners.get(note) ?? []) listener();
    };
    // A failed call to the core (an IOError, or the FormatError of an answer that does not read)
    // is no parts; any other failure is thrown on.
    this.#read(note, lines).then(
      settle,
      (error) => settle(fallbackWhenExpected(error, { lines: [] }, IOError, FormatError)),
    );
  }

  /**
   * The book of note `note`, made on first use and kept as the newest; past MAX_RESTING_NOTES the
   * book used longest ago is let go.
   */
  #book(note: string): TokenBook {
    const book = this.#books.get(note) ?? new TokenBook();
    this.#books.delete(note);
    this.#books.set(note, book);
    const oldest = this.#books.keys().next();
    if (this.#books.size > MAX_RESTING_NOTES && oldest.done !== true) {
      this.#books.delete(oldest.value);
    }
    return book;
  }
}
