/**
 * @module
 * The drawings plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The drawings plugin's English, by id.
 */
export const DRAWINGS_WORDS = {
  plugin: "drawings",
  english: {
    "pen.name": "Create freehand drawings",
    "pen.toolDescription": "Draw by hand with a pen or a highlighter",
    "tool.stroke.pen": "Pen",
    "tool.stroke.highlighter": "Highlighter",
    "tool.stroke.eraser": "Eraser",
    "tool.stroke.preciseEraser": "Precision eraser",
    "tool.stroke.lasso": "Lasso",
    "pen.smart": "Smart drawing",
    "stroke.tool": "Tool",
    "stroke.opacity": "Opacity",
    "stroke.opacityStop": "{percent}%",
    "stroke.turnIntoShape": "Turn into shape",
    "stroke.mirrorPoints": "{count, plural, one {# point} other {# points}}",
  },
} as const satisfies PluginWordsSlice;
