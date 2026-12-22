/**
 * @module
 * How the arranging plugin's view commands run on the board's screen (#163, #191, #1307): each
 * reads its input and edits the selection through the board's port (`PluginPort.selectionEdits`,
 * ADR-0376). Arrange and flip are offered while blocks or lines are selected; align and distribute
 * while blocks are, so a selection of lines alone leaves their keys to the page.
 */
import type { PluginHandler, PluginPort } from "@notorious/app/plugin";
import { alignSelection, distributeSelection } from "./alignSelection.ts";
import { arrangeSelection } from "./arrangeSelection.ts";
import { ALIGN_INPUT, ARRANGE_INPUT, DISTRIBUTE_INPUT, FLIP_INPUT } from "./arrangingViews.ts";
import { flipSelection } from "./flipSelection.ts";

/**
 * Whether anything is selected, blocks or lines.
 */
function someSelected(_: unknown, port: PluginPort): boolean {
  return port.selection.length > 0 || port.connectorSelection.length > 0;
}

/**
 * Whether blocks are selected.
 */
function blocksSelected(_: unknown, port: PluginPort): boolean {
  return port.selection.length > 0;
}

/**
 * The arranging plugin's view command handlers, by name.
 */
export const ARRANGING_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.selection.arrange": {
    run: (input, port) => void arrangeSelection(port, ARRANGE_INPUT.read(input, "input").to),
    available: someSelected,
  },
  "app.selection.flip": {
    run: (input, port) => void flipSelection(port, FLIP_INPUT.read(input, "input").axis),
    available: someSelected,
  },
  "app.selection.align": {
    run: (input, port) => void alignSelection(port, ALIGN_INPUT.read(input, "input").edge),
    available: blocksSelected,
  },
  "app.selection.distribute": {
    run: (input, port) =>
      void distributeSelection(port, DISTRIBUTE_INPUT.read(input, "input").axis),
    available: blocksSelected,
  },
});
