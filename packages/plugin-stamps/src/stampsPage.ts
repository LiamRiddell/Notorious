/**
 * @module
 * Everything the stamps plugin hands the page (ADR-0364 and its addendum): the stamp block kind, as
 * its drawing for the canvas and its view for the app. The plugin has no commands of its own; a
 * stamp is placed by `board.block.add` and changed by `board.block.style`, which the shared
 * packages own; the registry refuses to make a stamp while the plugin is off.
 */
import type { BlockKindPart, PagePlugin } from "@notorious/app/plugin";
import type { CommandPlugin } from "@notorious/commands";
import { STAMP_DRAWING } from "./stampDrawing.ts";
import { STAMPS_MODEL } from "./stampsModel.ts";
import { STAMP_VIEW } from "./stampView.ts";
import { STAMPS_WORDS_PART } from "./stampsWords.ts";

/**
 * The stamps plugin's commands: none, since its blocks are made and changed by the board's own.
 */
export const STAMPS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "stamps",
  commands: Object.freeze([]),
});

/**
 * The stamp kind as the page takes it.
 */
export const STAMP_KIND: BlockKindPart<"stamp"> = Object.freeze({
  kind: "stamp",
  drawing: STAMP_DRAWING,
  view: STAMP_VIEW,
});

/**
 * The stamps plugin's page parts.
 */
export const STAMPS_PAGE: PagePlugin = Object.freeze({
  plugin: "stamps",
  commands: STAMPS_COMMANDS,
  blockKinds: Object.freeze([STAMP_KIND]),
  model: STAMPS_MODEL,
  words: STAMPS_WORDS_PART,
});
