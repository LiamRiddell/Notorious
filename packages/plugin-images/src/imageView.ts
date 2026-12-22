/**
 * @module
 * The image's view (#176, ADR-0117): its card shows its picture, or a placeholder of its size until
 * the picture is shown. It has no add tool that places it with a click: pictures come in by a drop,
 * a paste, the file dialog or an agent's `board.image.add`. Its one way to make it, Image, opens the
 * system's Open dialog (Ctrl+Shift+K), from the rail's More blocks and the board's Add menu. It has
 * no text to edit where it sits, so a double click and Enter enter crop mode (#180, ADR-0124); its
 * alt text is set from its toolbar. Its toolbar is Crop, Replace and Alt text, its alignment and
 * Lock, or Unlock alone on an image locked in place. The images plugin hands it to the page with
 * the image's drawing (`imagesPage.ts`, ADR-0388).
 */
import {
  ALIGN_SECTION,
  type BlockContext,
  type BlockKindView,
  type EditRequest,
  GROUP_SECTION,
  keptRows,
  type KindInstance,
  lazyEditing,
  LOCK_SECTION,
  type MakeRow,
  type MenuRow,
  plainInstance,
  type Point,
  type SceneBlock,
  styleSections,
  UNLOCK_SECTION,
} from "@notorious/app/plugin";
import { translate, worded } from "./imagesWords.ts";
import { IMAGE } from "./imageDefinition.ts";
import { ImageCard } from "./imageCard.tsx";
import { cropCall, PICTURE_SECTION } from "./imageRows.ts";

/**
 * The image's name editor, loaded on the first rename or when the board is idle (#95, ADR-0122),
 * its read-only card shown until then.
 */
const EDITOR = lazyEditing(
  "image",
  () => import("./imageNameEditor.tsx").then((module) => module.ImageNameEditor),
  ImageCard,
);

/**
 * The image's name, all of it selected.
 */
const NAME_SELECTED: EditRequest = Object.freeze({ field: "title", entry: "select-all" });

/**
 * The image's toolbar: Crop, Replace and Alt text (ADR-0124), its style from its declaration (none
 * yet), its alignment, then Lock, or Unlock alone on an image locked in place.
 */
const IMAGE_TOOLBAR = Object.freeze([
  PICTURE_SECTION,
  ...styleSections(IMAGE.style),
  ALIGN_SECTION,
  GROUP_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The way to make an image: pictures from this computer, through the system's Open dialog.
 */
export const IMAGE_MAKES: readonly MakeRow[] = Object.freeze([
  worded<MakeRow>("image.name", {
    id: "image",
    icon: "image",
    get description() {
      return translate("image.tip");
    },
    command: "app.image.open",
  }),
]);

/**
 * What a screen reader hears as an image's name (#1898): the name it carries, else "Untitled
 * image", never the alt text, which the summary says apart.
 */
export function imageAccessibleName(block: SceneBlock): string {
  const name = block.title.replace(/\s+/g, " ").trim();
  return name === "" ? translate("image.untitled") : name;
}

/**
 * What a screen reader hears after an image's name: "alt text: ground floor plan", or "no alt text"
 * (#1898), so the mirror reads "Image, Site plan, alt text: ground floor plan" and no ready picture
 * is announced as decorative. An image whose picture failed to decode adds "picture can't be
 * shown", the words its card draws, so a person who cannot see the card is told the same (#3457).
 * The name is the file name kept at the drop, so an image with no alt text is still named.
 */
export function imageAccessibleSummary(block: SceneBlock): string {
  const alt = block.text.replace(/\s+/g, " ").trim();
  const words = alt === ""
    ? translate("image.noAltSummary")
    : translate("image.altSummary", { alt });
  return block.picture?.state === "failed"
    ? `${words}, ${translate("image.failedSummary")}`
    : words;
}

/**
 * The image's menu rows for the selection (#1896), the first of the reference whiteboard's image
 * menu: Crop (Enter), Replace as a submenu of its two sources, and Edit alt text (Ctrl+Alt+A), the
 * kind rows the image's interaction row declares, and under Export Save picture as and Copy
 * picture, the original file written through the save dialog and put on the clipboard. They are for
 * one image; a selection of several offers none of them.
 */
export function imageMenuRows(blocks: readonly SceneBlock[]): readonly MenuRow[] {
  const [only, second] = blocks;
  if (only === undefined || second !== undefined) return Object.freeze([]);
  const block = only.id;
  // Replace's two sources, as the rows of its submenu.
  const sources: readonly MenuRow[] = [
    {
      id: "replace-computer",
      label: translate("image.replaceComputer"),
      icon: "folder-open",
      does: { command: "app.image.replace", input: { block } },
    },
    {
      id: "replace-clipboard",
      label: translate("image.replaceClipboard"),
      icon: "clipboard-paste",
      kbd: "Ctrl Shift R",
      does: { command: "app.image.replace_from_clipboard", input: {} },
    },
  ];
  // Crop, Replace, Edit alt text, then Save picture as and Copy picture under Export.
  return Object.freeze([
    {
      id: "crop",
      label: translate("image.cropPicture"),
      icon: "crop",
      kbd: "Enter",
      does: { command: "app.image.crop", input: { block } },
    },
    {
      id: "replace",
      label: translate("image.replace"),
      icon: "refresh-cw",
      does: { items: sources },
    },
    {
      id: "edit-alt-text",
      label: translate("image.editAlt"),
      icon: "type",
      kbd: "Ctrl Alt A",
      does: { command: "app.image.alt_text", input: { block } },
    },
    {
      id: "image.export.save",
      label: translate("image.savePicture"),
      icon: "download",
      does: { command: "app.image.save", input: { block } },
    },
    {
      id: "image.export.copy",
      label: translate("image.copyPicture"),
      icon: "copy",
      does: { command: "app.image.copy_picture", input: { block } },
    },
  ]);
}

/**
 * The image's instance: its menu rows made again when the selected image or the language changes,
 * and its toolbar fixed.
 */
function imageInstance(context: BlockContext<"image">): KindInstance {
  const kept = keptRows(() => imageMenuRows(context.blocks()));
  return { ...plainInstance([], IMAGE_TOOLBAR), changed: kept.renew, menuRows: kept.rows };
}

/**
 * The image's view.
 */
export const IMAGE_VIEW: BlockKindView<"image"> = Object.freeze({
  kind: "image",
  definition: IMAGE,
  tool: null,
  card: Object.freeze({ Body: ImageCard, offsetTop: 0, measuresHeight: false }),
  // Its name renames in place on the header, from F2 and a double press on the header's name;
  // a double click on the picture and Enter crop it (ADR-0124, ADR-0450).
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["title"] as const),
    onEnter: NAME_SELECTED,
    onPointer: (at: Point): EditRequest => ({ field: "title", entry: "pointer", caret: at }),
    textSize: () => null,
  }),
  // A double click or Enter crops the image (ADR-0124).
  opens: cropCall,
  makes: IMAGE_MAKES,
  toolbar: IMAGE_TOOLBAR,
  // The most its bar is wide (#1794): the reference whiteboard's image bar is 822; 10% more is 904.
  toolbarWidth: 904,
  accessibleName: imageAccessibleName,
  accessibleSummary: imageAccessibleSummary,
  mount: (context: BlockContext<"image">) => imageInstance(context),
});
