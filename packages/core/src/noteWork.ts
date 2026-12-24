/**
 * @module
 * The results of a board's notes for whoever writes them down: a person's export, an agent's export
 * and an agent's read of a note. A board nobody has open has none worked out when it is asked for,
 * and one just edited has the results of the text before, so each note is worked out from the very
 * text being written before anything is answered. A view that has the text worked out already
 * lends its results; every other text goes to the Solve pool under a key of its own, so two reads at
 * once never overtake each other and neither overtakes what a person types.
 *
 * ```mermaid
 * flowchart LR
 *   PERSON["A person's board, project or vault export"] --> NOTES["workNotes: id and text"]
 *   AGENT["board.export.files, board.note.read"] --> NOTES
 *   NOTES --> HELD{"worked out on the open board?"}
 *   HELD -->|"yes, this text"| RESULTS["Results by note"]
 *   HELD -->|"no"| POOL["Solve pool, behind what is on screen"] --> RESULTS
 * ```
 */
import type { NoteText } from "@notorious/model";
import { ProtocolError } from "@notorious/protocol";
import type { NoteWorkedOut } from "@notorious/solve-engine";
import { loggedFallback } from "@notorious/validation/errorReports";
import type { BoardView, Solve } from "./boardView.ts";

/**
 * The most notes one read has worked out as soon as those on a person's screen; the notes of a
 * longer one, a whole board's, wait behind them.
 */
const SOON = 8;

/**
 * How many times notes were worked out here, which keeps each time's keys its own.
 */
let times = 0;

/**
 * The results of `notes` by note, from `view` where it has that text worked out and from `solve`
 * otherwise. A note Solve has no answer for, all of them while Solve is off, is left out, as the
 * person's card shows none; one that fails is logged and left out too.
 */
export async function workNotes(
  solve: Solve,
  view: Pick<BoardView, "workedOut"> | null,
  notes: readonly NoteText[],
): Promise<Map<string, NoteWorkedOut>> {
  const worked = await view?.workedOut(notes) ?? new Map<string, NoteWorkedOut>();
  const left = notes.filter(({ id }) => !worked.has(id));
  const time = times++;
  const priority = left.length > SOON ? "background" : "visible";
  await Promise.all(left.map(async ({ id, text }) => {
    const answer = await solve.work(`read:${time}:${id}`, text, priority)
      .catch((error: unknown) => loggedFallback(error, null, "core", ProtocolError));
    if (answer !== null) worked.set(id, answer);
  }));
  return worked;
}
