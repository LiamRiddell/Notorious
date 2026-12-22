/**
 * @module
 * How the groups plugin's view commands run on the board's screen (#188, ADR-0392): each builds
 * the selection's host from the board's port (`PluginPort`: the selection, the blocks as drawn,
 * selecting, the status line and the selection's edits) and groups or ungroups it as Ctrl+G and
 * Ctrl+Shift+G always have. Group is always available, so Ctrl+G never opens the webview's find;
 * with an edit open, or fewer than two blocks selected, it does nothing. Ungroup is offered while
 * anything is selected, and with only frames selected it unwraps them, as the reference
 * whiteboard's does.
 */
import { newItemId, type PluginHandler, type PluginPort } from "@notorious/app/plugin";
import { groupSelection, type GroupSelectionHost, ungroupOrUnwrap } from "./groupSelection.ts";

/**
 * Whether anything is selected, blocks or lines, as the page's own selection commands read it.
 */
function someSelected(_: unknown, port: PluginPort): boolean {
  return port.selection.length > 0 || port.connectorSelection.length > 0;
}

/**
 * What grouping the selection reads and does, over the board's port.
 */
export function groupHost(port: PluginPort): GroupSelectionHost {
  return {
    selection: () => port.selection,
    block: (id) => port.drawn.block(id),
    blocks: () => port.drawn.blocks(),
    run: async (calls) => (await port.selectionEdits.write(calls)) !== null,
    select: (ids) => port.select(ids),
    say: (message) => port.say(message),
  };
}

/**
 * The groups plugin's view command handlers, by name.
 */
export const GROUP_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.selection.group": {
    run: (_, port) => {
      if (!port.editing) void groupSelection(groupHost(port), newItemId("b"));
    },
  },
  "app.selection.ungroup": {
    run: (_, port) =>
      void ungroupOrUnwrap(groupHost(port), () => Promise.resolve(port.unwrapSelection())),
    available: someSelected,
  },
});
