/**
 * @module
 * The Solve plugin's part of a note's editor (`NoteEditorPart`, #1544), loaded with the editor:
 * each expression colored with the kit's Solve colors by the categories Solve Engine reads its
 * parts as (ADR-0162, `solveTokens.ts`) and each line's result at its right (the slot's result
 * column) while the line is as it was worked out. Results follow the typing: each answer Solve
 * sends while the note is edited is drawn beside the lines it was worked out for, so `2 * 3 =`
 * shows 6 as it is typed (#490). Only the lines on screen are asked about, and the note's drawing
 * (`noteDecorations.ts` in the app) draws only the lines a keystroke touched.
 *
 * The words offered as a word is typed (the list under the caret, ADR-0161) are held back until a
 * later release (`solve.suggestions`, ADR-0421): while the feature is held the editor is handed no
 * list, so no list appears, no key is bound and `solve.suggest` is never asked, and typing in a
 * Solve note is plain text editing. The developer switch of a development run opens it again.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["open: the edit opens"] --> LIVE["LiveResults: the latest answer"]
 *   LIVE -->|"answer"| END["ResultWidget at a line's end"]
 *   BOOK["TokenBook"] -->|"colorsOf"| COLORS["Solve's colors"]
 *   SHOWN["shown: the lines on screen"] -->|"unasked"| ASK["solve.tokens"] --> BOOK
 *   OPEN -->|"solve.suggestions open"| WORDS["noteSuggestions: solve.suggest"]
 * ```
 */
import { fallbackWhenExpected, FormatError, IOError } from "@notorious/validation/errors";
import {
  type LineResult,
  type NoteEdit,
  type NoteEditorPart,
  type NoteEditSession,
  type OpenNoteLines,
  pageFeatureIsOn,
} from "@notorious/app/plugin";
import {
  Decoration,
  lineLook,
  noteSuggestions,
  type ScreenLine,
  WidgetType,
} from "@notorious/app/noteEditor";
import {
  type AskedLine,
  keepParts,
  type LineTokens,
  MAX_ASKED_LINES,
  MAX_ASKED_TEXT,
  TokenBook,
} from "./solveTokens.ts";
import { readTokensOf } from "./solveNotes.ts";

/**
 * The held feature of the words offered as a word is typed (ADR-0421), in the plugin feature table
 * (`@notorious/plugins`), returning in a later release.
 */
export const SUGGESTIONS_FEATURE = "solve.suggestions";

/**
 * The result to show at the end of each line: a line's result shows while its text is still
 * the text that was worked out, so a result never sits beside a line it is not for.
 */
export function shownResults(
  original: readonly string[],
  current: readonly string[],
  results: readonly LineResult[],
): Map<number, LineResult> {
  const shown = new Map<number, LineResult>();
  for (const result of results) {
    const line = result.line;
    if (line < current.length && original[line] === current[line]) shown.set(line, result);
  }
  return shown;
}

/**
 * The part of a result's element the widget writes: its class, text, tooltip and error mark.
 */
export interface ResultElement {
  readonly classList: { contains(name: string): boolean };
  textContent: string | null;
  title: string;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * A line's result, drawn at the line's right as the kit draws it on a NoteLine.
 */
export class ResultWidget extends WidgetType {
  constructor(readonly result: LineResult) {
    super();
  }
  override eq(other: ResultWidget): boolean {
    return other.result.text === this.result.text && other.result.error === this.result.error;
  }
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "nui-note__result";
    this.show(span);
    return span;
  }
  /**
   * A line whose result changed keeps its element and has its text put in it, rather than the
   * element being taken out and a new one inserted: a name changed above can change a hundred
   * results in one answer, and each new element is a node the page styles its line again for
   * (#1502).
   */
  override updateDOM(dom: ResultElement): boolean {
    if (!dom.classList.contains("nui-note__result")) return false;
    this.show(dom);
    return true;
  }
  /**
   * Puts the result's text and its error mark in `span`, writing only what differs.
   */
  private show(span: ResultElement): void {
    const { text, error } = this.result;
    if (span.textContent !== text) span.textContent = text;
    if (span.title !== text) span.title = text;
    if (error && !span.hasAttribute("data-error")) span.setAttribute("data-error", "");
    else if (!error && span.hasAttribute("data-error")) span.removeAttribute("data-error");
  }
}

/**
 * What the note's coloring reads: the text Solve last worked out, line by line, and its results
 * by line.
 */
export interface SolveLines {
  readonly worked: readonly string[];
  readonly results: ReadonlyMap<number, LineResult>;
}

/**
 * The lines of `text` and `results` by line, as the coloring reads them.
 */
export function solveLines(text: string, results: readonly LineResult[]): SolveLines {
  return {
    worked: text.split(/\r?\n/),
    results: new Map(results.map((result) => [result.line, result])),
  };
}

/**
 * A note's latest answer while it is edited: the text Solve worked out and its results. The
 * editor hands it each new answer as it reaches the page, and the coloring draws again, so a
 * result appears beside a line as soon as Solve has worked that line out.
 */
export class LiveResults {
  #lines: SolveLines;
  #results: readonly LineResult[];
  readonly #listeners = new Set<() => void>();

  constructor(text: string, results: readonly LineResult[]) {
    this.#lines = solveLines(text, results);
    this.#results = results;
  }

  /**
   * The text last worked out and its results.
   */
  get lines(): SolveLines {
    return this.#lines;
  }

  /**
   * Takes a new answer: `results` worked out for `text`. The same results list again changes
   * nothing, so a redraw of the editor for another reason draws no more.
   */
  update(text: string, results: readonly LineResult[]): void {
    if (results === this.#results) return;
    this.#results = results;
    this.#lines = solveLines(text, results);
    for (const listener of this.#listeners) listener();
  }

  /**
   * Calls `listener` on each new answer; answers how to stop.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/**
 * The result to draw beside line `index` (from 0) while it reads `text`: its result in the last
 * answer, while the line is still the text Solve worked out; otherwise none.
 */
export function resultBeside(
  lines: SolveLines,
  index: number,
  text: string,
): LineResult | undefined {
  const result = lines.results.get(index);
  return result !== undefined && lines.worked[index] === text ? result : undefined;
}

/**
 * The expressions of `screen` whose text Solve was not yet asked about, nor is being asked about:
 * at most MAX_ASKED_LINES of them, none longer than MAX_ASKED_TEXT.
 */
export function unasked(
  screen: Iterable<ScreenLine>,
  lines: SolveLines,
  book: TokenBook,
  asking: ReadonlySet<string>,
): AskedLine[] {
  const wanted: AskedLine[] = [];
  for (const { text, number } of screen) {
    // The cheap refusals first: most lines on screen were asked about already.
    if (text.length > MAX_ASKED_TEXT || book.get(text) !== undefined || asking.has(text)) continue;
    const answered = resultBeside(lines, number - 1, text) !== undefined;
    if (lineLook(text, answered, lines.worked[number - 1] === text) !== "expression") continue;
    wanted.push({ line: number - 1, text });
    if (wanted.length === MAX_ASKED_LINES) break;
  }
  return wanted;
}

/**
 * Asks for Solve's parts of the lines asked about, in the note being edited.
 */
export type AskTokens = (lines: readonly AskedLine[]) => Promise<LineTokens>;

/**
 * A note's lines as Solve draws them, for the latest answer `live` holds: each line's result at
 * its end, Solve's colors where its parts came and the kit's until then, and the lines on screen
 * asked about with `ask` (none asked when it is null). A new answer may define a name or drop one,
 * which the color of a lone name hangs on, so those parts are let go before the lines draw again.
 */
export function solveNoteLines(live: LiveResults, ask: AskTokens | null = null): OpenNoteLines {
  return (redraw) => {
    const book = new TokenBook();
    const asking = new Set<string>();
    let gone = false;
    const stop = live.subscribe(() => {
      book.forgetNamed();
      redraw();
    });
    return {
      answer: (index, text) => {
        const result = resultBeside(live.lines, index, text);
        return result === undefined
          ? undefined
          : Decoration.widget({ widget: new ResultWidget(result), side: 1 });
      },
      settled: (index, text) => live.lines.worked[index] === text,
      colorsOf: (text) => book.colorsOf(text),
      shown: (screen) => {
        if (ask === null) return;
        const wanted = unasked(screen, live.lines, book, asking);
        if (wanted.length === 0) return;
        for (const { text } of wanted) asking.add(text);
        const settle = (answer: LineTokens) => {
          for (const { text } of wanted) asking.delete(text);
          keepParts(book, wanted, answer);
          if (!gone) redraw();
        };
        // Lines Solve could not be asked about keep the kit's colors: a failed call to the core
        // (an IOError, or the FormatError of an answer that does not read) is no parts.
        ask(wanted).then(
          settle,
          (error) => settle(fallbackWhenExpected(error, { lines: [] }, IOError, FormatError)),
        );
      },
      close: () => {
        gone = true;
        stop();
      },
    };
  };
}

/**
 * Whether a feature held inside a released plugin is on (ADR-0421), as the page's host answers.
 */
export type FeatureIsOn = (feature: string) => boolean;

/**
 * The Solve plugin's part of a note's editor, reading `featureIsOn`: for each edit, the note's
 * lines as Solve draws them, asked of the note's Solve worker through the core, and the words
 * offered as a word is typed only while `solve.suggestions` is on (it is held back for now, so the
 * editor gets no list and binds no key); with no way to reach the core the results the note has
 * are drawn and nothing is asked.
 */
export function solveNoteEditor(featureIsOn: FeatureIsOn): NoteEditorPart {
  return Object.freeze({
    open(edit: NoteEdit): NoteEditSession {
      const live = new LiveResults(edit.text, edit.results);
      const call = edit.call;
      const update = (text: string, results: readonly LineResult[]) => live.update(text, results);
      if (call === null) return { lines: solveNoteLines(live), extension: [], update };
      const tokens = readTokensOf(call);
      return {
        lines: solveNoteLines(live, (lines) => tokens(edit.note, lines)),
        // Held back (ADR-0421): no list, no key and no call while the feature is held.
        extension: featureIsOn(SUGGESTIONS_FEATURE)
          ? noteSuggestions((line, text, at) =>
            call.call("solve.suggest", { board: call.board, note: edit.note, line, text, at })
          )
          : [],
        update,
      };
    },
  });
}

/**
 * The Solve plugin's part of a note's editor on the page, reading the page's host.
 */
export const SOLVE_NOTE_EDITOR: NoteEditorPart = solveNoteEditor(pageFeatureIsOn);
