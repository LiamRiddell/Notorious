/**
 * @module
 * Clear content on the person's selection (rule N1 of the interaction model, ADR-0417): the
 * handler of `app.selection.clear_content`, which Ctrl+Backspace and the menu's Clear content row
 * run. It sends `board.block.clear_content` for the selected blocks that may change, as one
 * change; a selection locked in place whole is told how to unlock it.
 */
import type { BoardMessage } from "./boardMessage.ts";
import type { SelectionEdits } from "./plugins/selectionEdits.ts";
import type { BoardPort, ViewHandler } from "./pageCommands/pageCommandTypes.ts";

/**
 * Clears the content of the selection's blocks that may change, as one change: a block with
 * nothing to clear is left as it is by the command. A selection locked whole is told how to
 * unlock it.
 */
export async function clearSelectionContent(
  edits: SelectionEdits,
  say: (message: BoardMessage) => void,
): Promise<void> {
  const { free, locked } = edits.unlocked();
  if (free.length === 0 && locked > 0) {
    say(edits.lockedHint());
    return;
  }
  if (free.length === 0) return;
  await edits.write([{ command: "board.block.clear_content", input: { ids: [...free] } }]);
}

/**
 * The handler of `app.selection.clear_content`.
 */
export const CLEAR_CONTENT_HANDLER: ViewHandler = Object.freeze({
  run: (_: unknown, port: BoardPort) =>
    void clearSelectionContent(port.selectionEdits, (message) => port.say(message)),
  available: (_: unknown, port: BoardPort) => port.selection.length > 0,
});

/**
 * The page's own handlers by name with Clear content's joined, for the page's handler map.
 */
export function withClearContent(
  handlers: Readonly<Record<string, ViewHandler>>,
): [string, ViewHandler][] {
  return [...Object.entries(handlers), ["app.selection.clear_content", CLEAR_CONTENT_HANDLER]];
}
