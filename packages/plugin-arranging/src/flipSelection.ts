/**
 * @module
 * Flipping the selection (#163, ADR-0218), run by the arranging plugin's handler on the board's
 * port (ADR-0376), in the app and the story harness alike: the selection's unlocked blocks go to
 * `board.block.flip` as one change, and when the board answers that nothing changed (no change
 * number, as for a lone sticky), the status line says why rather than nothing. A refusal (someone holds a block) is said
 * by the run itself, naming who.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Shift+H, Shift+V, the Flip rows"] --> FLIP["flipSelection"]
 *   FLIP -->|"board.block.flip"| BOARD["The board, one change"]
 *   BOARD -->|"nothing changed"| SAY["The status line: only shapes and images flip"]
 * ```
 */
import { failure } from "@notorious/app/plugin";
import type { CommandCall, PluginPort } from "@notorious/app/plugin";
import type { FlipAxis } from "@notorious/model/blocks";

/**
 * What the status line says when a flip changed nothing: a lone block of a kind that does not
 * flip.
 */
export const NOTHING_TO_FLIP = "Only shapes and images flip";

/**
 * The call that flips `blocks` on `axis`.
 */
export function flipCall(blocks: readonly string[], axis: FlipAxis): CommandCall {
  return { command: "board.block.flip", input: { ids: [...blocks], axis } };
}

/**
 * Flips the selection on `axis`; nothing with nothing selected that may change.
 */
export async function flipSelection(port: PluginPort, axis: FlipAxis): Promise<void> {
  // Locked blocks keep their place and their look (#136).
  const blocks = port.selectionEdits.changeable();
  if (blocks.length === 0) return;
  const answer = await port.selectionEdits.write([flipCall(blocks, axis)]);
  if (answer !== null && !answer.changed) port.say(failure(NOTHING_TO_FLIP));
}
