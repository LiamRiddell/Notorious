/**
 * @module
 * The stickies plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The stickies plugin's English, by id.
 */
export const STICKIES_WORDS = {
  plugin: "stickies",
  english: {
    "sticky.textLabel": "Sticky text",
    "sticky.titleLabel": "Sticky title",
    "sticky.titleTip": "Title",
    "bar.sticky.square": "Square",
    "bar.sticky.rectangle": "Rectangle",
    "bar.sticky.shape": "Sticky shape",
    "bar.sticky.size": "Size",
    "menu.sticky.color": "Color",
    "sticky.author.unknown": "Unknown",
    "sticky.author.agent": "Agent: {name}",
    "bar.sticky.showAuthor": "Show author",
    "bar.sticky.fontStyle": "Font style",
    "bar.sticky.tags": "Tags",
    "tool.sticky.sizeName": "{size, select, S {Small} M {Medium} L {Large} other {{size}}}",
    "tool.sticky.colorAndSize": "{color}, {size}",
    "tool.sticky.colorSizeAndShape": "{color}, {size}, {shape}",
    "tool.sticky.shape": "Shape",
    "tool.sticky.brandColors": "Brand colors",
    "tool.sticky.sizeAndName": "{size}, {name}",
    "sticky.name": "Sticky note",
    "sticky.toolDescription": "A colored note for a quick idea",
    "sticky.bulk": "Bulk mode",
  },
} as const satisfies PluginWordsSlice;
