/**
 * @module
 * The core's side of the commands on the mark of where a person last looked at a board (#4330,
 * ADR-0719): the page says the person is there, clears what changed since, or takes the clearing
 * back. The mark is the person's own, so only their windows reach it: an agent is refused every
 * app command, and a hidden window that draws pictures is nobody looking.
 */
import { LOOK_CLEAR_INPUT, LOOK_INPUT, LOOK_RESTORE_INPUT } from "@notorious/commands";
import type { BoardPoint, LookSince } from "@notorious/protocol";
import type { LastLooked } from "./lastLooked.ts";
import { isRenderName } from "./windowSession.ts";

/**
 * The commands on the mark, by name.
 */
export const LOOK_COMMANDS: ReadonlySet<string> = new Set([
  "app.history.look",
  "app.history.look.clear",
  "app.history.look.restore",
]);

/**
 * Runs one of `LOOK_COMMANDS` for `window`, which shows `vault`, and answers where the board's
 * list of changes starts.
 */
export async function runLookCommand(
  marks: LastLooked,
  name: string,
  input: unknown,
  vault: string | null,
  window: string,
): Promise<LookSince> {
  if (isRenderName(window)) return { since: null };
  return { since: await looked(marks, name, input, vault, window) };
}

/**
 * Where the list starts once the command has run, or null when nothing is listed.
 */
async function looked(
  marks: LastLooked,
  name: string,
  input: unknown,
  vault: string | null,
  window: string,
): Promise<BoardPoint | null> {
  if (name === "app.history.look.clear") {
    const { board, point } = LOOK_CLEAR_INPUT.read(input, "input");
    return await marks.clear(vault, board, point);
  }
  if (name === "app.history.look.restore") {
    return await marks.restore(vault, LOOK_RESTORE_INPUT.read(input, "input").board);
  }
  const { board, sign } = LOOK_INPUT.read(input, "input");
  return await marks.sign(vault, board, window, sign);
}
