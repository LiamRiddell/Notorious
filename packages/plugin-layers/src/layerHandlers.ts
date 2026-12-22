/**
 * @module
 * How the layers plugin's view commands run on the board's screen (#140, ADR-0134, ADR-0377).
 * Each reaches the board through its port (`PluginPort`): the Layers panel's place at the right of
 * the board is the board store's, which keeps one docked panel at a time and the kept view's panel
 * across a reload; the active layer is the board controller's, which puts every new block on it;
 * and Move to layer runs `board.block.move_to_layer` on the selection the board controller holds.
 */
import type { PluginHandler, PluginPort } from "@notorious/app/plugin";
import { SHOWN_INPUT } from "@notorious/commands";
import { LAYER_INPUT } from "./layerCommands.ts";

/**
 * Whether the person has something selected: a block or a line, as the board's own selection
 * commands read it.
 */
function someSelected(_: unknown, port: PluginPort): boolean {
  return port.selection.length > 0 || port.connectorSelection.length > 0;
}

/**
 * The layers plugin's view command handlers, by name.
 */
export const LAYER_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.selection.move_to_layer": {
    run: (input, port) => port.moveToLayer(LAYER_INPUT.read(input, "input").layer),
    available: someSelected,
  },
  "app.layers.toggle": {
    run: (input, port) =>
      port.setLayersOpen(SHOWN_INPUT.read(input, "input").visible ?? !port.layersOpen),
  },
  "app.layers.set_active": {
    run: (input, port) => port.setActiveLayer(LAYER_INPUT.read(input, "input").layer),
  },
});
