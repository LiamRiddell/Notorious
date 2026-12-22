/**
 * @module
 * The image (#176, ADR-0117): a picture on the board. It holds its `image`, the vault blob with
 * the original file (named by the SHA-256 of its bytes, written once and never changed) and the
 * picture's size in pixels; its alt text, the stored `text`, which screen readers, search and
 * exports read; and its name, the stored `title` (ADR-0450), the file's name at a drop or a paste,
 * shown in its header and renamed there. The caption band returns in 0.49.0 with a field of its own. A handle scales it
 * keeping its proportions, down to 16 by 16, and it turns. Scale to original size sets it back to
 * its picture's size, at most 1,000 board units on its long side.
 *
 * It is written to JSON Canvas as a `file` node naming `images/<blob>` in the export, its picture,
 * alt text and name under `notorious`; to Markdown as `![alt text](images/<blob>)` in an
 * "Images" file, its name on the line after; and to CSV as a row with the file, the alt text,
 * the name and the picture's size.
 *
 * The images plugin's model part (ADR-0368, ADR-0388): what a picture is (its export path, its
 * sizes, its alt text's limit) stays the model's (`picture.ts` there), since a table's covers and
 * a Mermaid diagram's drawing are pictures too; the kind's definition, its style and its writers
 * are here.
 */
import { BORDER_STYLES, MAX_TITLE } from "@notorious/protocol";
import {
  type Block,
  canvasImage,
  canvasKind,
  canvasNodeStyle,
  type CanvasStyle,
  croppedSize,
  defineBlock,
  flipText,
  IMAGE_MINIMUM_SIZE,
  imageExportPath,
  imageSizeWithin,
  markdownAlt,
  MAX_ALT_TEXT,
  MAX_ORIGINAL_SIDE,
  OPACITY_SHAPE,
  readStyle,
  type StyleDeclarations,
} from "@notorious/model/blocks";

/**
 * The image's nouns.
 */
const IMAGE_NOUN = Object.freeze({
  bare: "image",
  indefinite: "an image",
  plural: "images",
});

/**
 * The image's style (#180, ADR-0124): a border, none until one is chosen, with its opacity, dash
 * and thickness, drawn inside the box with the picture inset by its thickness; and its corners'
 * radius in board units, which rounds the picture and the border alike.
 */
const IMAGE_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  border: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: false,
    default: "none",
  },
  borderOpacity: OPACITY_SHAPE,
  borderStyle: { type: "choice", group: "shape", choices: BORDER_STYLES, default: "solid" },
  borderWidth: {
    type: "number",
    group: "shape",
    minimum: 0,
    maximum: 24,
    step: 1,
    auto: false,
    default: 2,
  },
  cornerRadius: {
    type: "number",
    group: "shape",
    minimum: 0,
    maximum: 100,
    step: 1,
    auto: false,
    default: 0,
  },
});

/**
 * Whether an image is cropped to a circle (#1896): its crop names the `circle` shape.
 */
export function isCircle(
  block: { readonly image?: { readonly crop?: { readonly shape?: string } } },
): boolean {
  return block.image?.crop?.shape === "circle";
}

/**
 * An image's border and corners as drawn (ADR-0124): the border's thickness when one is chosen
 * (none until it is), and the corner radius, each at most half the shorter side of a box `w` by
 * `h`, so the picture inside never turns inside out. A circle crop (#1896) takes the largest
 * radius there is, half the shorter side, whatever corners the style chose.
 */
export function imageEdges(
  style: unknown,
  w: number,
  h: number,
  circle = false,
): { readonly border: number; readonly radius: number } {
  const set = readStyle(IMAGE, style);
  const chosen = set.border !== undefined && set.border !== "none";
  const width = set.borderWidth ?? IMAGE_BORDER_WIDTH;
  const most = Number.isFinite(w) && Number.isFinite(h) ? Math.max(0, Math.min(w, h) / 2) : 0;
  const radius = circle ? most : set.cornerRadius ?? 0;
  return {
    border: chosen && Number.isFinite(width) ? Math.min(Math.max(0, width), most) : 0,
    radius: Number.isFinite(radius) ? Math.min(Math.max(0, radius), most) : 0,
  };
}

/**
 * A chosen border's thickness when the image's style names none: its declaration's default.
 */
const IMAGE_BORDER_WIDTH = 2;

/**
 * The Markdown file a board's images are written into, one each.
 */
export const IMAGE_SECTION = "Images";

/**
 * An image's Markdown: the picture with its alt text, and its name in italics after it.
 */
export function imageMarkdown(block: Block): string {
  if (block.image === undefined) return "";
  const picture = `![${markdownAlt(block.text)}](${imageExportPath(block.image)})`;
  const caption = markdownAlt(block.title);
  return caption === "" ? `${picture}\n` : `${picture}\n\n*${caption}*\n`;
}

/**
 * What an image carries under `notorious` in JSON Canvas: its kind, its style, its picture, its
 * alt text and its name, so an import reads it back.
 */
function canvasLook(block: Block): CanvasStyle {
  return {
    notorious: {
      kind: "image",
      style: block.style,
      ...(block.image === undefined ? {} : { image: { ...block.image } }),
      ...(block.text === "" ? {} : { alt: block.text }),
      // Kept under `caption`, the key every earlier file and the model's import read (ADR-0450).
      ...(block.title === "" ? {} : { caption: block.title }),
    },
  };
}

/**
 * Text a JSON Canvas node carries under `notorious`, or "" for none or text too long to hold.
 */
function canvasText(value: unknown, limit: number): string {
  return typeof value === "string" && value.length <= limit && value.isWellFormed() ? value : "";
}

/**
 * The image's definition.
 */
export const IMAGE = defineBlock({
  kind: "image",
  noun: IMAGE_NOUN,
  defaultSize: { w: 320, h: 240 },
  minimumSize: IMAGE_MINIMUM_SIZE,
  resize: "keep-ratio",
  layer: "card",
  marquee: "touch",
  fields: {
    // Its name (ADR-0450): the file's name at a drop or a paste, renamed from its header.
    title: "name",
    body: false,
    collapsible: false,
    target: false,
    image: true,
    maxText: MAX_ALT_TEXT,
  },
  style: IMAGE_STYLE,
  canContain: false,
  rotatable: true,
  flips: true,
  solve: false,
  // A cropped image goes back to the size of the part it shows (ADR-0124).
  originalSize: (block) =>
    block.image === undefined ? null : imageSizeWithin(croppedSize(block.image), MAX_ORIGINAL_SIDE),
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    // Its name edits in place on its header (ADR-0450); Enter and a double click still crop.
    textInPlace: "name",
    typing: "none",
    activation: "crop",
    onCreate: "select",
    drawToAdd: "none",
    dots: "hover",
    handles: "all",
    // The reference whiteboard's image menu (#1896): Crop, Replace, Edit alt text, then Flip; the
    // original size is on the bar's Size menu, and Save picture as and Copy picture sit under
    // Export.
    kindRows: Object.freeze(["crop", "replace", "edit-alt-text", "flip"]),
    // A picture reads as content: its header shows only while it is selected or hovered
    // (design specification §3.6, ADR-0455).
    header: Object.freeze({ icon: "image", atRest: false }),
  }),
  formats: {
    jsonCanvas: {
      // Other tools show the file; Notorious reads the picture, alt text and name back.
      write: (block) =>
        block.image === undefined
          ? { type: "text", text: block.text, ...canvasLook(block) }
          : { type: "file", file: imageExportPath(block.image), ...canvasLook(block) },
      read: (node, place) => {
        if (node.type !== "file" || canvasKind(node, undefined) !== "image") return null;
        const image = canvasImage(node.notorious?.image);
        if (image === undefined) return null;
        return {
          ...place,
          kind: "image",
          image,
          title: canvasText(node.notorious?.caption, MAX_TITLE),
          text: canvasText(node.notorious?.alt, MAX_ALT_TEXT),
          ...canvasNodeStyle(node, { style: IMAGE_STYLE, noun: IMAGE_NOUN }),
        };
      },
    },
    markdown: {
      section: IMAGE_SECTION,
      entry: (block) => imageMarkdown(block),
    },
    csv: {
      columns: ["file", "alt", "name", "picture_width", "picture_height", "flip"],
      row: (block) => [
        block.image === undefined ? "" : imageExportPath(block.image),
        block.text,
        block.title,
        String(block.image?.width ?? ""),
        String(block.image?.height ?? ""),
        flipText(block),
      ],
    },
  },
});
