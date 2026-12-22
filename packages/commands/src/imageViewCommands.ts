/**
 * @module
 *
 * The image's view commands (ADR-0124, ADR-0482): what a person does to one image's picture on their
 * own screen, run by the window that shows the board. Open adds pictures from this computer, Crop
 * enters crop mode, Replace swaps the picture (from this computer or the clipboard), Save picture
 * as and Copy picture hand out the original, and Alt text opens the field that describes it. The
 * ones that name an image take the one selected image when no block is given. Agents work on
 * pictures with `vault.image.store`, `board.image.*` and the core's `app.image.file.save`.
 */
import { FIELDS } from "./boardCommandInputs.ts";
import type { KeyBinding } from "./keyBindings.ts";
import type { ViewCommand } from "./registry.ts";
import { number, object, optional, type Schema } from "./schema.ts";

/**
 * No input.
 */
const NOTHING = object({});

/**
 * A board point a command places something at, or none for the middle of the view.
 */
const PLACE = optional(object({
  x: number({ min: -1e9, max: 1e9 }),
  y: number({ min: -1e9, max: 1e9 }),
}));

/**
 * The input of `app.image.open`: where the pictures go, or none for the middle of the view.
 */
export const IMAGE_PLACE_INPUT = object({ at: PLACE });

/**
 * The input of the commands that act on one image (ADR-0124): the image.
 */
export const IMAGE_BLOCK_INPUT = object({ block: FIELDS.block });

/**
 * The input of the commands that act on one image and take the one selected image when none is
 * named (#1896): Alt text, Save picture as and Copy picture, so a key or the palette runs them.
 */
export const IMAGE_PICKED_INPUT = object({ block: optional(FIELDS.block) });

/**
 * Builds a view command from its parts. Its name stays a literal type.
 */
function view<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[] = [],
): ViewCommand<Input> & { readonly name: Name } {
  return {
    kind: "view",
    name,
    title,
    description,
    effect: "write",
    input,
    ...(keys.length === 0 ? {} : { keys }),
  };
}

/**
 * The image's view commands, declared with literal names.
 */
export const IMAGE_VIEW_COMMAND_TABLE = [
  view(
    "app.image.open",
    "Image",
    "Opens Windows' Open dialog to add pictures from this computer (PNG, JPEG, GIF, WebP, BMP " +
      "and SVG, at most 30 MB and 32 megapixels each, 50 at a time): each is kept in the vault " +
      "once and added as an image, centered where asked or in the middle of the view, several " +
      "in a grid, as one change. Agents add pictures with vault.image.store and board.image.add.",
    IMAGE_PLACE_INPUT,
    [{ keys: "Ctrl+Shift+K", when: "board" }],
  ),
  view(
    "app.image.crop",
    "Crop image",
    "Enters crop mode on an image: drag a handle to resize the crop or inside it to slide it over " +
      "the picture, pick an aspect preset, then Enter keeps it with board.image.crop and Escape " +
      "leaves it. The original picture is never changed.",
    IMAGE_BLOCK_INPUT,
  ),
  view(
    "app.image.replace",
    "Replace image",
    "Opens Windows' Open dialog to choose the picture that takes an image's place, kept in the " +
      "vault and shown with board.image.replace: the image keeps its top left corner and width.",
    IMAGE_BLOCK_INPUT,
  ),
  view(
    "app.image.replace_from_clipboard",
    "Replace image with the clipboard's",
    "Replaces the one selected image's picture with the picture on the clipboard, or says the " +
      "clipboard has no image.",
    NOTHING,
    [{ keys: "Ctrl+Shift+R", when: "always" }],
  ),
  view(
    "app.image.save",
    "Save picture as",
    "Opens Windows' Save dialog to save an image's original picture outside the vault, its name " +
      "filled in from the image's name and the picture's own kind, then writes it there with " +
      "app.image.file.save, byte for byte and never replacing a file. Not the crop, not the " +
      "block as the board draws it (Export as image does that). With no `block`, the one " +
      "selected image.",
    IMAGE_PICKED_INPUT,
  ),
  view(
    "app.image.copy_picture",
    "Copy picture",
    "Puts an image's original picture on the clipboard as a picture, a PNG (a picture that is " +
      "not one is drawn once at its own size, at most 8,192 pixels on a side), not the block " +
      "as the board draws it (Copy as image does that). With no `block`, the one selected image.",
    IMAGE_PICKED_INPUT,
  ),
  view(
    "app.image.alt_text",
    "Alt text",
    "Opens the field under the toolbar that describes an image for screen readers and search, " +
      "at most 1,000 characters: Enter saves, Shift+Enter adds a line, and Escape keeps the text. " +
      "With no `block`, the one selected image.",
    IMAGE_PICKED_INPUT,
    [{ keys: "Ctrl+Alt+A", when: "selection" }],
  ),
] as const satisfies readonly ViewCommand[];
