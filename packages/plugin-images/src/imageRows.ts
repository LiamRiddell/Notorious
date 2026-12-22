/**
 * @module
 * The image's own toolbar section (#180, ADR-0124, #1896), in the reference whiteboard's order:
 * Replace, a menu of the picture's two sources, From this computer (Windows' Open dialog) and From
 * the clipboard (Ctrl+Shift+R); Download, which saves the original file through Windows' Save
 * dialog; Alt text, which opens the field that describes it (Ctrl+Alt+A); Crop, which enters crop
 * mode (Enter); and Size, a menu that sets the images to their original size or half of it.
 * Replace, Alt text and Crop act on one image and none on an image locked in place; Download reads
 * one image, locked or not; Size acts on every selected image.
 */
import {
  type CommandCallOf,
  type ControlChoice,
  type ControlEnabled,
  type SceneBlock,
  SECTION_ORDER,
  type SelectionView,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import { translate, worded } from "./imagesWords.ts";

/**
 * Entering crop mode on an image: what a double click, Enter and Crop run (ADR-0124).
 */
export function cropCall(block: SceneBlock): CommandCallOf {
  return { command: "app.image.crop", input: { block: block.id } };
}

/**
 * Why a picture control cannot run for a selection, or true when it can: one image, not locked.
 */
export function oneImageEnabled(selection: SelectionView): ControlEnabled {
  const [only, second] = selection.blocks;
  if (only === undefined || second !== undefined) {
    return { reason: translate("image.pickOne") };
  }
  return only.locked ? { reason: translate("image.unlock") } : true;
}

/**
 * Why a picture control that only reads the image cannot run for a selection, or true when it can:
 * one image, locked in place or not (Download changes nothing on the board).
 */
export function oneImageReadable(selection: SelectionView): ControlEnabled {
  const [only, second] = selection.blocks;
  return only === undefined || second !== undefined ? { reason: translate("image.pickOne") } : true;
}

/**
 * The one selected image's input for a control that only reads it, or none.
 */
function oneImageRead(selection: SelectionView): readonly { readonly block: string }[] {
  return oneImageReadable(selection) === true && selection.blocks[0] !== undefined
    ? [{ block: selection.blocks[0].id }]
    : [];
}

/**
 * The one selected image's input, or none for any other selection.
 */
function oneImage(selection: SelectionView): readonly { readonly block: string }[] {
  return oneImageEnabled(selection) === true && selection.blocks[0] !== undefined
    ? [{ block: selection.blocks[0].id }]
    : [];
}

/**
 * Replace's two sources (#1896), as the menu lists them: the Open dialog, and the picture on the
 * clipboard, whose key Ctrl+Shift+R the row shows because it is what that key does.
 */
const REPLACE_CHOICES: readonly ControlChoice[] = Object.freeze([
  worded<ControlChoice>("image.replaceComputer", {
    id: "computer",
    icon: "folder-open",
    command: "app.image.replace",
    inputs: oneImage,
    enabled: oneImageEnabled,
  }),
  worded<ControlChoice>("image.replaceClipboard", {
    id: "clipboard",
    icon: "clipboard-paste",
    shortcut: "Ctrl Shift R",
    command: "app.image.replace_from_clipboard",
    inputs: (selection: SelectionView) => oneImageEnabled(selection) === true ? [{}] : [],
    enabled: oneImageEnabled,
  }),
]);

/**
 * The input that sets every selected image to `size`: one change naming them all, or none for
 * a selection holding anything but images.
 */
function sizeInput(size: "original" | "half") {
  return (selection: SelectionView): readonly { ids: readonly string[]; size: string }[] => {
    const images = selection.blocks.filter((block) => !block.locked);
    return images.length === 0 ? [] : [{ ids: images.map((block) => block.id), size }];
  };
}

/**
 * Size's two choices (#1896): the reference whiteboard's Original size at 1x and Half of original
 * size at 0.5x.
 */
const SIZE_CHOICES: readonly ControlChoice[] = Object.freeze([
  worded<ControlChoice>("image.sizeOriginal", {
    id: "original",
    icon: "maximize",
    command: "board.image.size",
    inputs: sizeInput("original"),
  }),
  worded<ControlChoice>("image.sizeHalf", {
    id: "half",
    icon: "minimize",
    command: "board.image.size",
    inputs: sizeInput("half"),
  }),
]);

/**
 * "No alt text yet" while the one selected image has none, which the Alt text button marks with a
 * warning dot (#180).
 */
export function altTextMissing(selection: SelectionView): string | undefined {
  const [only, second] = selection.blocks;
  return only !== undefined && second === undefined && only.text.trim() === ""
    ? translate("image.noAlt")
    : undefined;
}

/**
 * The image's section: Crop, Replace and Size menus, then Alt text, marked while the image has none.
 */
export const PICTURE_SECTION: ToolbarSection = Object.freeze({
  id: "picture",
  order: SECTION_ORDER.picture,
  priority: 60,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("image.replace", {
      id: "replace",
      kind: "menu",
      icon: "refresh-cw",
      action: Object.freeze({ choices: REPLACE_CHOICES }),
      state: () => undefined,
      enabled: oneImageEnabled,
    }),
    worded<ToolbarControl>("image.download", {
      id: "download",
      kind: "button",
      icon: "download",
      action: Object.freeze({ command: "app.image.save", inputs: oneImageRead }),
      state: () => undefined,
      enabled: oneImageReadable,
    }),
    worded<ToolbarControl>("image.altText", {
      id: "alt-text",
      kind: "button",
      icon: "type",
      shortcut: "Ctrl Alt A",
      action: Object.freeze({ command: "app.image.alt_text", inputs: oneImage }),
      state: () => undefined,
      enabled: oneImageEnabled,
      attention: altTextMissing,
    }),
    worded<ToolbarControl>("image.cropPicture", {
      id: "crop",
      kind: "button",
      icon: "crop",
      shortcut: "Enter",
      action: Object.freeze({ command: "app.image.crop", inputs: oneImage }),
      state: () => undefined,
      enabled: oneImageEnabled,
    }),
    worded<ToolbarControl>("image.size", {
      id: "size",
      kind: "menu",
      icon: "ruler",
      action: Object.freeze({ choices: SIZE_CHOICES }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});
