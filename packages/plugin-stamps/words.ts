/**
 * @module
 * The stamps plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The stamps plugin's English, by id.
 */
export const STAMPS_WORDS = {
  plugin: "stamps",
  english: {
    "stamp.cardLabel": "{stamp} stamp, placed by {name}",
    "stamp.number": "Number {number}",
    "stamp.thumbsUp": "Thumbs up",
    "stamp.thumbsDown": "Thumbs down",
    "stamp.plusOne": "Plus one",
    "stamp.check": "Check",
    "stamp.cross": "Cross",
    "stamp.heart": "Heart",
    "stamp.star": "Star",
    "stamp.question": "Question",
    "stamp.exclamation": "Exclamation",
    "stamp.group.votes": "Votes",
    "stamp.group.marks": "Marks",
    "stamp.group.numbers": "Numbers",
    "similar.stamps": "All stamps like these",
    "similar.stamp": "All {stamp} stamps",
    "stamp.menu": "Stamp",
    "stamp.name": "Stamp",
    "stamp.toolDescription": "Stamp a mark on a block",
  },
} as const satisfies PluginWordsSlice;
