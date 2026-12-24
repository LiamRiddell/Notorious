/**
 * @module
 * Working notes out for an agent's read: `board.note.read` asks for a note's Solve results and Total
 * (#1742) and `board.export.files` for those of every note it writes (#3986). The gateway hands the
 * notes' texts, as the board has just answered them, to the host's `SolveRunner`. A host with no
 * Solve, Solve switched off, or a Solve that fails leaves a note without results, and the answer
 * holds its text alone; a failure is logged and never reaches the agent.
 */
import type { RequestCommand, WorkedNote } from "@notorious/commands";
import type { ServerMessage } from "@notorious/protocol";
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * Works notes of `board` out with Solve: the results of each one's lines and its Total, by the
 * note's id, each from the text given. A note Solve has no results for is left out, every one while
 * Solve is off. The host works them out so that a read never overtakes what the person types.
 */
export type SolveRunner = (
  board: string,
  notes: readonly { readonly id: string; readonly text: string }[],
) => Promise<ReadonlyMap<string, WorkedNote>>;

/**
 * No results: for a command that asks for none, and a host with no Solve.
 */
const NONE: ReadonlyMap<string, WorkedNote> = new Map();

/**
 * The results of the notes a command asks Solve to work out (`RequestCommand.works`), by note. The
 * command says which they are, and all of them are worked out: an answer that left some out would
 * read as notes with nothing to work out. A Solve that fails is logged, and none has results.
 */
export async function workedNotes(
  solve: SolveRunner | undefined,
  command: RequestCommand,
  board: string,
  input: unknown,
  reply: Extract<ServerMessage, { type: "blocks" }>,
): Promise<ReadonlyMap<string, WorkedNote>> {
  if (command.works === undefined || solve === undefined) return NONE;
  const notes = command.works(input, reply);
  if (notes.length === 0) return NONE;
  return await solve(board, notes).catch((error) => loggedFallback(error, NONE, "agent"));
}
