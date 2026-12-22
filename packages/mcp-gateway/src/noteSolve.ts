/**
 * @module
 * Working a note out for an agent's read (#1742): `board.note.read` asks for the note's Solve results
 * and Total, and the gateway hands the note's text to the host's `SolveRunner` after the board has
 * answered the read. A host with no Solve, Solve switched off, or a Solve that fails leaves the note
 * without results, and the answer holds its lines alone; a failure is logged and never reaches the
 * agent.
 */
import type { RequestCommand, WorkedNote } from "@notorious/commands";
import type { ServerMessage } from "@notorious/protocol";
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * Works a note out with Solve, for `board.note.read` (#1742): the results of its lines and its
 * Total, or null when Solve is off or could not work the note out. `key` names the note for the
 * worker and is never the person's own key for it, so a read never overtakes what the person
 * types; `text` is the note's text as the board holds it.
 */
export type SolveRunner = (key: string, text: string) => Promise<WorkedNote | null>;

/**
 * The most notes one read has worked out at once.
 */
const MAX_WORKED_NOTES = 8;

/**
 * The notes of a read that a command asks Solve to work out (`RequestCommand.works`), by id: the
 * results Solve gave each, and none for a note it gave none or when the host holds no Solve. A
 * Solve that fails is logged and the note reads without results.
 */
export async function workedNotes(
  solve: SolveRunner | undefined,
  command: RequestCommand,
  board: string,
  input: unknown,
  reply: Extract<ServerMessage, { type: "blocks" }>,
): Promise<ReadonlyMap<string, WorkedNote>> {
  const worked = new Map<string, WorkedNote>();
  if (command.works === undefined || solve === undefined) return worked;
  for (const note of command.works(input, reply).slice(0, MAX_WORKED_NOTES)) {
    const answer = await solve(`${board}:${note.id}`, note.text)
      .catch((error): null => loggedFallback(error, null, "agent"));
    if (answer !== null) worked.set(note.id, answer);
  }
  return worked;
}
