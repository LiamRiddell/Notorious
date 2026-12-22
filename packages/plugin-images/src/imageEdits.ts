/**
 * @module
 * The images plugin's edits (#176, #180, ADR-0117, ADR-0124): `board.image.add` places a picture
 * the vault already keeps, `board.image.match_size` sets images to the first one's width or
 * height, `board.image.crop` shows a part of a picture, `board.image.replace` shows another picture
 * and `board.image.alt_text` describes one. Each plans against the board wherever a board is
 * planned (the board worker, the core's MCP gateway), and is in the palette and the tool list
 * while the plugin is on (ADR-0364, ADR-0388). `board.image.match_size` takes at most
 * `MAX_LAYOUT_BLOCKS` images, the core's bound on every edit that lays out a selection.
 */
import {
  type EditCommand,
  FIELDS,
  list,
  MAX_LAYOUT_BLOCKS,
  nullable,
  object,
  oneOf,
  optional,
  type Schema,
  text,
} from "@notorious/commands";
import { MAX_ALT_TEXT } from "@notorious/model/blocks";
import { IMAGE_ASSET, IMAGE_CROP, ROTATION } from "@notorious/protocol";
import { MAX_POINTER_GRANTS } from "@notorious/protocol/contentPointer";
import {
  planAltText,
  planCrop,
  planImageAdd,
  planMatchSize,
  planReplace,
  planSize,
} from "./imagePlans.ts";

/**
 * Builds an edit command from its parts, so each one reads as a single declaration.
 */
function edit<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  plan: EditCommand<Input>["plan"],
): EditCommand<Input> {
  return { kind: "edit", name, title, description, effect: "write", input, plan };
}

/**
 * An image's alt text as an edit takes it.
 */
const ALT_TEXT = text({ max: MAX_ALT_TEXT, description: "Its alt text" });

/**
 * `board.image.add`: an image of a picture already in the vault, centered on a point.
 */
const IMAGE_ADD = edit(
  "board.image.add",
  "Add an image",
  "Adds an image showing a picture already in the vault (`image`, as vault.image.store " +
    "answers it), centered on `x` and `y`. Its width is `w` and its height follows the " +
    "picture's proportions; without `w` it is the picture's own size, at most 1,000 board " +
    "units on its long side, and neither side is ever under 16. `text` is its alt text (at " +
    "most 1,000 characters), which screen readers and search read; `title` its caption, " +
    "shown under it. It may go inside a frame (`parent`) and turn (`rotation`, degrees " +
    "clockwise about its center). One call, or one board_batch, may name at most " +
    `${MAX_POINTER_GRANTS} different pictures or files; place more in more than one call.`,
  object({
    id: FIELDS.block,
    image: IMAGE_ASSET,
    x: FIELDS.coordinate,
    y: FIELDS.coordinate,
    w: optional(FIELDS.size),
    text: optional(ALT_TEXT),
    title: optional(FIELDS.title),
    parent: optional(FIELDS.block),
    rotation: optional(ROTATION),
  }),
  (input, _board, at) => planImageAdd(input, at),
);

/**
 * `board.image.match_size`: every image after the first at the first's width or height.
 */
const MATCH_SIZE = edit(
  "board.image.match_size",
  "Match width or height",
  "Sets every image after the first in `ids` to the first's width (`dimension: width`) or " +
    "height (`dimension: height`), each keeping its own proportions, as one change. Refused " +
    "with bad_block for a block that is not an image.",
  object({
    ids: list(FIELDS.block, { max: MAX_LAYOUT_BLOCKS, min: 2 }),
    dimension: oneOf(["width", "height"], "Match the first image's width or its height"),
  }),
  (input, board) => planMatchSize(input, board),
);

/**
 * `board.image.crop`: the part of its picture an image shows.
 */
const CROP = edit(
  "board.image.crop",
  "Crop an image",
  "Crops an image to `rect`: the part of its picture it shows, as shares of the picture's " +
    "width and height from its top left corner (0 to 1), or null for the whole picture again. " +
    "The picture stays where it is on the board and the image's box becomes the part it " +
    "shows; the original file is never changed. A `rect` with `shape` circle shows the part as " +
    "a circle and must keep a square of the picture (refused with invalid otherwise); with no " +
    "shape it is the rectangle. Refused with bad_block for a block that is not an image.",
  object({ id: FIELDS.block, rect: nullable(IMAGE_CROP) }),
  (input, board) => planCrop(input, board),
);

/**
 * `board.image.replace`: another picture in an image's place.
 */
const REPLACE = edit(
  "board.image.replace",
  "Replace an image's picture",
  "Shows another picture in an image (`image`, as vault.image.store answers it), keeping its " +
    "top left corner and its width; its height follows the new picture's proportions, its " +
    "crop goes and its alt text is cleared. One undo puts the old picture back.",
  object({ id: FIELDS.block, image: IMAGE_ASSET }),
  (input, board) => planReplace(input, board),
);

/**
 * `board.image.size`: images at their original size or half of it.
 */
const SIZE = edit(
  "board.image.size",
  "Set images to their original size or half of it",
  "Sets each image in `ids` to the size of the part of its picture it shows, a pixel to a board " +
    "unit and at most 1,000 units on its long side (`size` original), or half of that (`size` half), " +
    "never under 16, about its middle, as one change and one undo step. Refused with bad_block " +
    "for a block that is not an image and missing for one not on the board; an image already " +
    "that size is left as it is.",
  object({
    ids: list(FIELDS.block, { max: MAX_LAYOUT_BLOCKS, min: 1, unique: true }),
    size: oneOf(["original", "half"], "The original size, or half of it"),
  }),
  (input, board) => planSize(input, board),
);

/**
 * `board.image.alt_text`: the text that describes an image.
 */
const ALT_TEXT_SET = edit(
  "board.image.alt_text",
  "Set an image's alt text",
  "Sets an image's alt text, at most 1,000 characters of plain text, which screen readers, " +
    "search and exports read. An empty text clears it.",
  object({ id: FIELDS.block, text: ALT_TEXT }),
  (input, board) => planAltText(input, board),
);

/**
 * The images plugin's edits, in the order the tool list shows them.
 */
export const IMAGE_EDITS: readonly EditCommand[] = Object.freeze([
  IMAGE_ADD,
  MATCH_SIZE,
  CROP,
  REPLACE,
  SIZE,
  ALT_TEXT_SET,
]);
