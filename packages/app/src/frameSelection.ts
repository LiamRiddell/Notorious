/**
 * @module
 * Framing the selection (#74), shared by the board controller and the story harness so a story
 * frames exactly as the app does. F with blocks selected, Create frame in the selection's menu and
 * More run `app.selection.frame`: `board.frame.wrap` puts a frame 40 board units around the
 * selection, the selected blocks inside it, as one change and one undo step; the new frame is
 * selected with its name open for typing, "Frame N" selected whole. A selection holding a block
 * locked in place is refused with a message, since framing changes the frame each block is in.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["F, Create frame"] --> LOCKED{"A selected block locked?"}
 *   LOCKED -->|"yes"| SAY["Locked items cannot be framed"]
 *   LOCKED -->|"no"| WRAP["board.frame.wrap"]
 *   WRAP --> NAME["The frame selected, its name open"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { SceneBlock } from "@notorious/canvas";
import type { CommandCall } from "./edits.ts";

/**
 * What the status line says when the selection holds a block locked in place.
 */
export const LOCKED_FRAME = "Locked items cannot be framed";

/**
 * What framing the selection reads and does.
 */
export interface FrameSelectionHost {
  selection(): readonly string[];
  block(id: string): SceneBlock | undefined;
  /**
   * Runs the calls as one change; false when the board refused them (and said why).
   */
  run(calls: readonly CommandCall[]): Promise<boolean>;
  select(ids: readonly string[]): void;
  /**
   * Opens the new frame's name for typing, all of it selected.
   */
  editName(id: string): void;
  say(message: BoardMessage): void;
}

/**
 * The call that frames `ids` in a frame of id `id`.
 */
export function frameSelectionCall(ids: readonly string[], id: string): CommandCall {
  return { command: "board.frame.wrap", input: { ids: [...ids], id } };
}

/**
 * Frames the selection in a new frame of id `id`, selects it and opens its name; says why and
 * does nothing when a selected block is locked in place. Answers the frame's id, or null when
 * nothing was framed.
 */
export async function frameSelection(
  host: FrameSelectionHost,
  id: string,
): Promise<string | null> {
  const ids = host.selection();
  if (ids.length === 0) return null;
  if (ids.some((selected) => host.block(selected)?.locked === true)) {
    host.say(failure(LOCKED_FRAME));
    return null;
  }
  if (!(await host.run([frameSelectionCall(ids, id)]))) return null;
  host.select([id]);
  host.editName(id);
  return id;
}
