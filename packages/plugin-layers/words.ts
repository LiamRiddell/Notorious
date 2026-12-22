/**
 * @module
 * The layers plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The layers plugin's English, by id.
 */
export const LAYERS_WORDS = {
  plugin: "layers",
  english: {
    "lay.layers": "Layers",
    "lay.new": "New layer",
    "lay.fromTop": "Layers, from the top",
    "lay.show": "Show {name}",
    "lay.hide": "Hide {name}",
    "lay.unlock": "Unlock {name}",
    "lay.lock": "Lock {name}",
    "lay.remove": "Remove {name}",
    "lay.defaultFixed": "Default is always shown, never locked and never removed",
  },
} as const satisfies PluginWordsSlice;
