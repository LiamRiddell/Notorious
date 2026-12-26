/**
 * @module
 * The history plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The history plugin's English, by id.
 */
export const HISTORY_WORDS = {
  plugin: "history",
  english: {
    "rec.lookNote":
      "To get blocks back, copy them, go back to now and paste. Restore isn't available yet.",
    "rec.pointGone": "That point is not in this board's history",
    "rec.hisFail": "History could not be read",
    "rec.boardHistory": "Board history",
    "rec.restore": "Restore this version",
    "rec.backToNow": "Back to now",
    "his.hidden":
      "{n, plural, one {# earlier change is not shown} other {# earlier changes are not shown}}",
    "his.merge": "accepted {name}'s work",
    "his.fromHere": "{change} · from this device",
    "his.fromDevice": "{change} · from {device}",
    "his.fromElsewhere": "{change} · from another device",
    "his.viewingEarlier": "Viewing an earlier version · read only",
    "his.viewing": "Viewing {when} · read only",
    "his.empty": "This board has no changes yet.",
  },
} as const satisfies PluginWordsSlice;
