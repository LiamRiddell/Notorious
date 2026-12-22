/**
 * @module
 * The tags plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The tags plugin's English, by id.
 */
export const TAGS_WORDS = {
  plugin: "tags",
  english: {
    "tag.create": 'Create "{name}"',
    "mainMenu.highlightTags": "Highlight tags",
    "mainMenu.noTags": "No tags on this board",
    "mainMenu.clearHighlight": "Clear highlight",
    "hil.hlMore": "Highlighting {names} and {count, number} more",
    "hil.hl": "Highlighting {names}",
    "hil.clear": "Clear",
    "tag.some": "Some",
    "tag.none": "No tags yet",
    "tag.noMatch": "No tag matches",
    "tag.search": "Search or create a tag",
    "tag.edit": "Edit tags",
    "tag.rename": "Rename {name}",
    "tag.remove": "Remove {name}",
  },
} as const satisfies PluginWordsSlice;
