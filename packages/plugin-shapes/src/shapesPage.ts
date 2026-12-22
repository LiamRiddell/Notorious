/**
 * @module
 * Everything the shapes plugin hands the page (ADR-0364 and its addendum): the shape block kind,
 * as its drawing for the canvas and its view for the app, its `board.shape.switch` command, which
 * its toolbar's shape type runs, and its model part. A shape is placed by `board.block.add` and
 * styled by `board.block.style`, which the shared packages own; the registry refuses to make a
 * shape while the plugin is off.
 */
import type { BlockKindPart, PagePlugin } from "@notorious/app/plugin";
import { SHAPE_DRAWING } from "./shapeDrawing.ts";
import { SHAPES_COMMANDS } from "./shapesCommands.ts";
import { SHAPES_MODEL } from "./shapesModel.ts";
import { SHAPE_VIEW } from "./shapeView.ts";
import { SHAPES_WORDS_PART } from "./shapesWords.ts";

/**
 * The shape kind as the page takes it.
 */
export const SHAPE_KIND: BlockKindPart<"shape"> = Object.freeze({
  kind: "shape",
  drawing: SHAPE_DRAWING,
  view: SHAPE_VIEW,
});

/**
 * The shapes plugin's page parts.
 */
export const SHAPES_PAGE: PagePlugin = Object.freeze({
  plugin: "shapes",
  commands: SHAPES_COMMANDS,
  blockKinds: Object.freeze([SHAPE_KIND]),
  model: SHAPES_MODEL,
  words: SHAPES_WORDS_PART,
});
