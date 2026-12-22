/**
 * @module
 * The arranging plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The arranging plugin's English, by id.
 */
export const ARRANGING_WORDS = {
  plugin: "arranging",
  english: {
    "bar.selectTwoOrMore": "Select two or more blocks",
  },
} as const satisfies PluginWordsSlice;
