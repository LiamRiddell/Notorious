/**
 * @module
 * Everything the layers plugin hands the page (ADR-0364, ADR-0377): its commands, the handlers of
 * its view commands and the Layers panel docked at the right of the board. The rows that run its
 * commands (the main menu's and the title bar's View, Layers; the selection menu's Arrange, Move to
 * layer) stay in the shared menus, shown only while the plugin is on (`pluginRows.ts`).
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { LAYERS_COMMANDS } from "./layerCommands.ts";
import { LAYER_HANDLERS } from "./layerHandlers.ts";
import { LayersPanel } from "./layersPanel.tsx";
import { LAYERS_WORDS_PART } from "./layersWords.ts";

/**
 * The layers plugin's page parts.
 */
export const LAYERS_PAGE: PagePlugin = Object.freeze({
  plugin: "layers",
  commands: LAYERS_COMMANDS,
  handlers: LAYER_HANDLERS,
  boardPanels: Object.freeze([LayersPanel]),
  words: LAYERS_WORDS_PART,
});
