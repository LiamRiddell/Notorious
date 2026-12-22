/**
 * @module
 * Arranging the selection in the stacking order (#191, ADR-0077), run by the arranging plugin's
 * handler on the board's port (ADR-0376), in the app and the story harness alike: the
 * selection's unlocked blocks go to `board.block.arrange` as one change, and when the board
 * answers that nothing moved (no change number), the status line says why rather than an error. A refusal (someone holds a block) is
 * said by the run itself, naming who.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Page Up, Ctrl+], the Arrange rows"] --> ARRANGE["arrangeSelection"]
 *   ARRANGE -->|"board.block.arrange"| BOARD["The board, one change"]
 *   BOARD -->|"nothing moved"| SAY["The status line: already there, nothing overlaps"]
 * ```
 */
import { failure } from "@notorious/app/plugin";
import { type CommandCall, NOTHING_TO_ARRANGE, type PluginPort } from "@notorious/app/plugin";
import type { ArrangeTarget } from "@notorious/model/blocks";

/**
 * The call that arranges `blocks` `to` where they go.
 */
export function arrangeCall(blocks: readonly string[], to: ArrangeTarget): CommandCall {
  return { command: "board.block.arrange", input: { blocks: [...blocks], to } };
}

/**
 * Arranges the selection `to` where it goes; nothing with nothing selected.
 */
export async function arrangeSelection(port: PluginPort, to: ArrangeTarget): Promise<void> {
  // Locked blocks keep their place in the stacking order (#136).
  const blocks = port.selectionEdits.changeable();
  if (blocks.length === 0) return;
  const answer = await port.selectionEdits.write([arrangeCall(blocks, to)]);
  if (answer !== null && !answer.changed) port.say(failure(NOTHING_TO_ARRANGE[to]));
}
