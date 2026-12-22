/**
 * @module
 * The presentations plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The presentations plugin's English, by id.
 */
export const PRESENTATIONS_WORDS = {
  plugin: "presentations",
  english: {
    "prsn.cannot": "That frame cannot be presented: it is not a frame, or it hides its content",
    "prsn.gone": "The frames being presented are gone",
    "pres.role": "presentation",
    "pres.presentation": "Presentation",
    "pres.stop": "Stop presenting",
    "pres.start": "Present",
    "pres.slide": "Slide {index, number} of {total, number}, {title}",
    "pres.progress": "Presentation progress",
  },
} as const satisfies PluginWordsSlice;
