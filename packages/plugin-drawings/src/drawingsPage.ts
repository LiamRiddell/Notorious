/**
 * @module
 * Everything the drawings plugin hands the page (ADR-0364 and its addendum, ADR-0390): the stroke
 * block kind, as its drawing for the canvas and its view for the app. The plugin hands in no
 * commands in this change: a drawing is added by `board.block.add` with its points, and Smart
 * drawing's `board.stroke.recognize` and the pen's `app.pen.*` stay in the shared packages, gated
 * by the registry while the plugin is off as its manifest says.
 */
import type { BlockKindPart, PagePlugin } from "@notorious/app/plugin";
import type { CommandPlugin } from "@notorious/commands";
import { DRAWINGS_MODEL } from "./drawingsModel.ts";
import { STROKE_DRAWING } from "./strokeDrawing.ts";
import { STROKE_VIEW } from "./strokeView.ts";
import { DRAWINGS_WORDS_PART } from "./drawingsWords.ts";

/**
 * The drawings plugin's commands: none handed in, since its commands are still the shared ones.
 */
export const DRAWINGS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "drawings",
  commands: Object.freeze([]),
});

/**
 * The stroke kind as the page takes it.
 */
export const STROKE_KIND: BlockKindPart<"stroke"> = Object.freeze({
  kind: "stroke",
  drawing: STROKE_DRAWING,
  view: STROKE_VIEW,
});

/**
 * The drawings plugin's page parts.
 */
export const DRAWINGS_PAGE: PagePlugin = Object.freeze({
  plugin: "drawings",
  commands: DRAWINGS_COMMANDS,
  blockKinds: Object.freeze([STROKE_KIND]),
  model: DRAWINGS_MODEL,
  words: DRAWINGS_WORDS_PART,
});
