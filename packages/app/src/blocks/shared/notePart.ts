/**
 * @module
 * What a plugin adds to notes (the Solve plugin, `@notorious/plugin-solve`, #1544): the colors of
 * the expression lines of a note at rest, and, while a note is edited, its lines' colors, what sits
 * at each line's end (Solve's result) and the editor's own extensions (the words offered as a word
 * is typed). The note itself is the core's: its text, its looks, its Markdown and its rows, which
 * read the results the core sends whether a plugin draws them or not. A note reaches the core
 * through the board's `BoardCall`, which the board screen hands its cards.
 *
 * The note's editor is loaded on first use (ADR-0122) and its drawing takes CodeMirror's view
 * from the second script (ADR-0167), so a plugin's editor part is loaded with it, never at start-up:
 * `editor` brings it in, and the plugin's page entry imports none of it.
 *
 * ```mermaid
 * flowchart LR
 *   CARD["A note's card at rest"] -->|"resting(call)"| RESTING["RestingNotes: colors, want"]
 *   EDITOR["A note's editor"] -->|"editor(), open(edit)"| SESSION["NoteEditSession"]
 *   SESSION -->|"lines"| DRAWING["noteDecorations: colors and each line's end"]
 *   SESSION -->|"extension"| FIELD["The text field"]
 *   RESTING & SESSION -->|"call"| CORE["The core, for the board"]
 * ```
 */
import type { Extension } from "@codemirror/state";
import type { Decoration } from "@codemirror/view";
import type { CoreMethodName, CoreMethodReply } from "@notorious/protocol";
import type { LineResult } from "./contract.ts";
import type { ColorSpan } from "../note/kitColors.ts";
import type { NoteRow } from "../note/noteRows.ts";
import type { ScreenLine } from "../note/noteDecorations.ts";

/**
 * What a note's parts ask the core: the colors of its lines and the words its editor offers. Asks
 * only, never an edit. An edit goes through the board's commands (`CardActions`), which refuse it
 * while the board is read only.
 */
export type NoteAsk = Extract<CoreMethodName, "solve.tokens" | "solve.suggest">;

/**
 * How a note on a board reaches the core: the board's id and a Core API call, as the board's own
 * parts make it.
 */
export interface BoardCall {
  readonly board: string;
  call<Name extends NoteAsk>(
    method: Name,
    params: Record<string, unknown>,
  ): Promise<CoreMethodReply<Name>>;
}

/**
 * What a note's lines are drawn from while it is edited.
 */
export interface NoteLines {
  /**
   * What sits at the end of line `index` (from 0) while it reads `text`, such as its result, or
   * undefined for nothing. A line with something at its end is drawn as an expression.
   */
  answer(index: number, text: string): Decoration | undefined;
  /**
   * Whether Solve has worked out line `index` (from 0) as it reads `text` now: false for a line
   * typed since the last answer, which keeps the look of a sum while it holds digits or an
   * operator, until Solve answers; true, or left out, for every other line, which is a sum only
   * when it has an answer (#3938).
   */
  settled?(index: number, text: string): boolean;
  /**
   * The colors of an expression line reading `text`. Never changed by the caller.
   */
  colorsOf(text: string): readonly ColorSpan[];
  /**
   * The lines on screen after each draw, which the lines may ask about.
   */
  shown?(screen: Iterable<ScreenLine>): void;
  /**
   * The field is gone: stop asking and drawing.
   */
  close?(): void;
}

/**
 * Makes the lines of one field; `redraw` draws the field again, called only from outside an
 * update of the field.
 */
export type OpenNoteLines = (redraw: () => void) => NoteLines;

/**
 * A note's edit as it opens: the note, the text it opened with, the results it had then, and how
 * it reaches the core (null where nothing answers).
 */
export interface NoteEdit {
  readonly note: string;
  readonly text: string;
  readonly results: readonly LineResult[];
  readonly call: BoardCall | null;
}

/**
 * What a plugin keeps for one edit of a note.
 */
export interface NoteEditSession {
  /**
   * The note's lines, in place of the kit's.
   */
  readonly lines: OpenNoteLines;
  /**
   * The plugin's own extensions of the note's text field.
   */
  readonly extension: Extension;
  /**
   * New results reached the page for the note, worked out for `text`.
   */
  update(text: string, results: readonly LineResult[]): void;
}

/**
 * A plugin's part of a note's editor, loaded with the editor.
 */
export interface NoteEditorPart {
  open(edit: NoteEdit): NoteEditSession;
}

/**
 * A plugin's colors of the notes at rest on one board.
 */
export interface RestingNotes {
  /**
   * The colors of a line of note `note` reading `text`, or undefined to keep the kit's.
   */
  colors(note: string, text: string): readonly ColorSpan[] | undefined;
  /**
   * The rows note `note`'s card draws now, whose expression lines it may ask about.
   */
  want(note: string, rows: readonly NoteRow[]): void;
  /**
   * New results came for note `note`: let go of what hangs on the names it defines.
   */
  forgetNamed(note: string): void;
  /**
   * Calls `listener` when colors of note `note` come; answers how to stop.
   */
  subscribe(note: string, listener: () => void): () => void;
}

/**
 * What a plugin adds to notes.
 */
export interface NotePart {
  /**
   * The colors of the notes at rest on the board `call` reaches: the same store for the same call.
   */
  resting(call: BoardCall): RestingNotes;
  /**
   * Brings in the plugin's part of the note's editor; called when the editor loads.
   */
  editor(): Promise<NoteEditorPart>;
}
