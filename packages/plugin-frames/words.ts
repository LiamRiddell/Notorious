/**
 * @module
 * The frames plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The frames plugin's English, by id.
 */
export const FRAMES_WORDS = {
  plugin: "frames",
  english: {
    "frm.none": "No frames yet",
    "frm.hint": "Frames group blocks and become slides.",
    "frm.addFrame": "Add a frame",
    "frame.nameLabel": "Frame name",
    "tool.frame":
      "{preset, select, custom {Custom} a4 {A4} letter {Letter} ratio_16_9 {16:9} ratio_4_3 {4:3} ratio_1_1 {1:1} slide {Slide} mobile {Mobile} tablet {Tablet} desktop {Desktop} other {{preset}}}",
    "frame.name": "Frame",
    "frame.toolDescription": "Group an area of the board, or make a slide",
    "frame.rename": "Rename",
    "frm.moreAct": "More actions for {name}",
    "frameCard.untitled": "Untitled frame",
    "frameCard.hidden": "Content hidden",
    "frameCard.collapsed": "Content collapsed",
    "frame.untitled": "Untitled frame",
    "frm.frames": "Frames",
    "frm.present": "Present",
    "frm.showAs": "Show frames as",
    "frm.list": "List",
    "frm.thumbnails": "Thumbnails",
    "frm.inOrder": "Frames, in order",
    "frm.actions": "{name} actions",
    "frm.showContent": "Show content",
    "frm.hideContent": "Hide content",
    "frm.addAfter": "Add frame after",
    "frm.exportImage": "Export as image",
    "frm.copyLink": "Copy link",
    "frm.hidden": "Content hidden",
    "bar.frame.format": "Format",
    "bar.frame.hideContents": "Hide contents",
    "bar.frame.selectContents": "Select contents",
    "bar.frame.clipContent": "Clip content",
    "bar.frame.fitToContents": "Fit to contents",
    "bar.frame.presentFromHere": "Present from here",
    "frame.exportImage": "Export frame as image",
    "frame.copyLink": "Copy link to frame",
    "frame.zoom": "Zoom to frame",
    "pageCommands.noSuchFrame": "There is no such frame on this board",
  },
} as const satisfies PluginWordsSlice;
