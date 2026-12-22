/**
 * @module
 * The templates plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The templates plugin's English, by id.
 */
export const TEMPLATES_WORDS = {
  plugin: "templates",
  english: {
    "templateDialog.description":
      "Every board in this vault can place these {count} {count, plural, one {block} other {blocks}} again.",
    "scr.tplSaved": "Saved {name} as a template",
    "templateDialog.title": "Save as template",
    "templateDialog.saving": "Saving…",
    "templateDialog.save": "Save",
    "templateDialog.name": "Name",
    "templateDialog.descriptionLabel": "Description",
    "templateDialog.descriptionPlaceholder": "What it is for",
    "templates.place": "Place",
    "templates.copy": "Copy to My templates",
    "templates.deleteAsk": "Delete this template? Boards keep their blocks.",
    "templates.delete": "Delete",
    "templates.keep": "Keep",
    "templates.rename": "Rename",
    "templates.title": "Templates",
    "templates.description":
      "Starters, and blocks saved from a board, for every board in this vault.",
    "templates.close": "Close",
    "templates.builtIn": "Built in",
    "templates.mine": "My templates",
    "templates.empty": "None yet. Select blocks, then choose Save as template from their menu.",
  },
} as const satisfies PluginWordsSlice;
