/**
 * @module
 * Everything the images plugin hands the page (ADR-0364 and its addendum, ADR-0388): its edits,
 * and the image block kind, as its drawing for the canvas and its view for the app, the view naming
 * the model part's definition. The view commands its rows run (`app.image.*`) open the board's own
 * Open dialog, crop mode and alt text field, so they and their handlers stay the core's.
 */
import type { BlockKindPart, PagePlugin } from "@notorious/app/plugin";
import { IMAGE_DRAWING } from "./imageDrawing.ts";
import { IMAGES_COMMANDS } from "./imagesCommands.ts";
import { IMAGES_MODEL } from "./imagesModel.ts";
import { IMAGE_VIEW } from "./imageView.ts";
import { IMAGES_WORDS_PART } from "./imagesWords.ts";

/**
 * The image kind as the page takes it.
 */
export const IMAGE_KIND: BlockKindPart<"image"> = Object.freeze({
  kind: "image",
  drawing: IMAGE_DRAWING,
  view: IMAGE_VIEW,
});

/**
 * The images plugin's page parts.
 */
export const IMAGES_PAGE: PagePlugin = Object.freeze({
  plugin: "images",
  commands: IMAGES_COMMANDS,
  blockKinds: Object.freeze([IMAGE_KIND]),
  model: IMAGES_MODEL,
  words: IMAGES_WORDS_PART,
});
