/**
 * @module
 * The Solve plugin's part of notes (`NotePart`, #1544): the colors of the notes at rest on a board,
 * from Solve's own categories (ADR-0164), and its part of the note's editor, loaded with the editor
 * (`noteEditing.ts`, ADR-0162, ADR-0161). Both ask the note's Solve worker through the core, for
 * the board the note is on, only while the plugin is on: with it off the note keeps the kit's
 * colors and asks nothing.
 *
 * ```mermaid
 * flowchart LR
 *   CARD["A note's card at rest"] -->|"resting(call)"| STORE["RestingParts of the board"]
 *   STORE -->|"solve.tokens"| CORE["The core, for the board"]
 *   EDITOR["The note's editor"] -->|"editor()"| EDITING["noteEditing.ts, loaded with it"]
 * ```
 */
import type { BoardCall, NotePart, NoteRow, RestingNotes } from "@notorious/app/plugin";
import { RestingParts } from "./restingParts.ts";
import { type AskedLine, lineColors, MAX_ASKED_LINES, type ReadTokens } from "./solveTokens.ts";

/**
 * Asks the core for Solve's parts of lines of a note on the board `call` reaches.
 */
export function readTokensOf(call: BoardCall): ReadTokens {
  return (note, lines) => call.call("solve.tokens", { board: call.board, note, lines });
}

/**
 * The expression lines of `rows` to ask Solve about: at most the lines the core takes at once.
 */
export function restingLines(rows: readonly NoteRow[]): AskedLine[] {
  const lines: AskedLine[] = [];
  for (const row of rows) {
    if (row.kind !== "line") continue;
    lines.push({ line: row.line, text: row.text });
    if (lines.length === MAX_ASKED_LINES) break;
  }
  return lines;
}

/**
 * The colors of the notes at rest that `parts` keeps: Solve's, with the kit's comments and labels,
 * for a line Solve gave parts; undefined, the kit's colors, for a line it gave none.
 */
export function restingNotes(parts: RestingParts): RestingNotes {
  return Object.freeze({
    colors: (note: string, text: string) => {
      const tokens = parts.parts(note, text);
      return tokens === undefined || tokens.length === 0 ? undefined : lineColors(text, tokens);
    },
    want: (note: string, rows: readonly NoteRow[]) => parts.want(note, restingLines(rows)),
    forgetNamed: (note: string) => parts.forgetNamed(note),
    subscribe: (note: string, listener: () => void) => parts.subscribe(note, listener),
  });
}

/**
 * The one store of each board's way of reaching the core: a board screen hands its cards one
 * call, so its cards share one store, and a store goes with the board screen that made it.
 */
const STORES = new WeakMap<BoardCall, RestingNotes>();

/**
 * The Solve plugin's part of notes.
 */
export const SOLVE_NOTES: NotePart = Object.freeze({
  resting(call: BoardCall): RestingNotes {
    const known = STORES.get(call);
    if (known !== undefined) return known;
    const store = restingNotes(new RestingParts(readTokensOf(call)));
    STORES.set(call, store);
    return store;
  },
  editor: () => import("./noteEditing.ts").then((module) => module.SOLVE_NOTE_EDITOR),
});
