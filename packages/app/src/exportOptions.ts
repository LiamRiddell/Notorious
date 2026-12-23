/**
 * @module
 * What the Export dialog's choices mean (#1735, ADR-0513, design specification 4.20.2): the formats
 * it offers and the file type under Picture, which formats take which of Area, Scale and
 * Background, how a choice becomes the command's format and arguments, and the size a picture
 * will have, so the dialog says "about 2,208 by 1,128 pixels" before anything is painted. No
 * option names a plan: an option that cannot apply says why in words instead.
 *
 * ```mermaid
 * flowchart LR
 *   CHOICES["Format, file type, area, scale, background"] --> FORMAT["commandFormat: png, jpg, boardsvg, pdf, ..."]
 *   CHOICES --> INPUT["commandInput: area, scale or width, look"]
 *   CHOICES --> SIZE["estimatedSize: pixels, page count"]
 * ```
 */
import type { BoardExportFormat } from "@notorious/protocol";
import type { MessageId } from "./messages/english.ts";

/**
 * What the dialog's Format control lists: a picture of the board, a PDF, the open text formats,
 * a Mermaid diagram's drawing or source, and a backup of the whole vault.
 */
export type ExportKind = "picture" | "pdf" | "markdown" | "csv" | "canvas" | "diagrams" | "vault";

/**
 * The file types under Picture.
 */
export type PictureType = "png" | "jpg" | "svg";

/**
 * The file types under Diagrams: each diagram's drawing, or its Mermaid source.
 */
export type DiagramType = "svg" | "mmd";

/**
 * Which part of the board a picture, a PDF or an SVG shows.
 */
export type ExportArea = "board" | "selection" | "oneFrame" | "drawn";

/**
 * A rectangle in board units.
 */
export interface AreaRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The pictures' scales the dialog offers, and the width in pixels beside them.
 */
export const SCALE_CHOICES = Object.freeze([1, 2, 3, 4] as const);

/**
 * A scale choice: pixels a board unit, or a width in pixels.
 */
export type ScaleChoice = (typeof SCALE_CHOICES)[number] | "width";

/**
 * The widest or tallest picture a window paints, in pixels: a width past it is refused.
 */
export const MAX_PICTURE_PIXELS = 8_192;

/**
 * The room round a picture of the board's blocks, in board units.
 */
export const PICTURE_ROOM = 16;

/**
 * The formats the Format control lists, in the order shown, each with its words.
 */
export const EXPORT_KINDS: readonly {
  readonly kind: ExportKind;
  readonly label: MessageId;
  readonly description: MessageId;
}[] = Object.freeze([
  {
    kind: "picture",
    label: "exportDialog.kind.picture",
    description: "exportDialog.kind.pictureDescription",
  },
  { kind: "pdf", label: "exportDialog.kind.pdf", description: "exportDialog.kind.pdfDescription" },
  {
    kind: "markdown",
    label: "exportDialog.format.markdown",
    description: "exportDialog.format.markdownDescription",
  },
  {
    kind: "csv",
    label: "exportDialog.format.csv",
    description: "exportDialog.format.csvDescription",
  },
  {
    kind: "canvas",
    label: "exportDialog.format.canvas",
    description: "exportDialog.format.canvasDescription",
  },
  {
    kind: "diagrams",
    label: "exportDialog.kind.diagrams",
    description: "exportDialog.kind.diagramsDescription",
  },
  {
    kind: "vault",
    label: "exportDialog.kind.vault",
    description: "exportDialog.kind.vaultDescription",
  },
]);

/**
 * Whether the format is painted by the window showing the board: a picture, a PDF, or the
 * diagrams' drawings (their source is text and needs no window).
 */
export function paintsBoard(kind: ExportKind, diagram: DiagramType): boolean {
  return kind === "pdf" || kind === "picture" || (kind === "diagrams" && diagram === "svg");
}

/**
 * Whether the format lets a person choose which part of the board it is of: a picture, a PDF, the
 * diagrams, and the Markdown files and CSV tables (#2612).
 */
export function takesArea(kind: ExportKind): boolean {
  return kind === "picture" || kind === "pdf" || ofSelectionOnly(kind);
}

/**
 * Whether the format is of the whole board or of the selection alone, never of one frame or of an
 * area drawn: the diagrams, and the text files of Markdown and CSV (#2612).
 */
export function ofSelectionOnly(kind: ExportKind): boolean {
  return kind === "diagrams" || kind === "markdown" || kind === "csv";
}

/**
 * Whether the format takes a scale: a PNG, a JPEG or a PDF has pixels; an SVG has none.
 */
export function takesScale(kind: ExportKind, picture: PictureType): boolean {
  return kind === "pdf" || (kind === "picture" && picture !== "svg");
}

/**
 * Whether the scale may be a width in pixels: a picture's, not a PDF's, whose pages follow their
 * frames.
 */
export function takesWidth(kind: ExportKind): boolean {
  return kind === "picture";
}

/**
 * Whether the format takes a background and a theme: everything painted, SVG included.
 */
export function takesBackground(kind: ExportKind): boolean {
  return kind === "picture" || kind === "pdf";
}

/**
 * Whether a transparent background can be chosen, or the words saying why it cannot: a JPEG holds
 * no transparency.
 */
export function transparencyRefusal(kind: ExportKind, picture: PictureType): MessageId | null {
  return kind === "picture" && picture === "jpg" ? "exportDialog.look.jpegNoTransparency" : null;
}

/**
 * The `format` the board export command takes for a choice, or null for a backup of the vault,
 * which is its own command.
 */
export function commandFormat(
  kind: ExportKind,
  picture: PictureType,
  diagram: DiagramType,
): BoardExportFormat | null {
  switch (kind) {
    case "picture":
      return picture === "svg" ? "boardsvg" : picture;
    case "diagrams":
      return diagram;
    case "vault":
      return null;
    default:
      return kind;
  }
}

/**
 * The extension of the one file a choice writes, or null for a folder of files.
 */
export function singleFileExtension(
  kind: ExportKind,
  picture: PictureType,
  oneFile: boolean,
): "canvas" | "png" | "jpg" | "svg" | "pdf" | null {
  if (kind === "pdf") return "pdf";
  if (kind === "picture") return picture;
  return kind === "canvas" && oneFile ? "canvas" : null;
}

/**
 * The pixels a picture of `area` will have: at `scale` pixels a board unit, or `width` pixels
 * across, never past MAX_PICTURE_PIXELS a side, and whether it was made smaller to fit that.
 */
export function pictureSize(
  area: AreaRect,
  look: { readonly scale: number; readonly width: number | null },
): { readonly width: number; readonly height: number; readonly scaledDown: boolean } {
  const wanted = look.width !== null && area.w > 0 ? look.width / area.w : look.scale;
  const fitting = Math.min(wanted, MAX_PICTURE_PIXELS / Math.max(area.w, area.h, 1));
  return {
    width: Math.max(1, Math.min(MAX_PICTURE_PIXELS, Math.round(area.w * fitting))),
    height: Math.max(1, Math.min(MAX_PICTURE_PIXELS, Math.round(area.h * fitting))),
    scaledDown: fitting < wanted,
  };
}

/**
 * The rectangle round some blocks with the room a picture leaves, or null for none.
 */
export function roomAround(
  blocks: readonly AreaRect[],
): AreaRect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const block of blocks) {
    if (![block.x, block.y, block.w, block.h].every(Number.isFinite)) continue;
    left = Math.min(left, block.x);
    top = Math.min(top, block.y);
    right = Math.max(right, block.x + block.w);
    bottom = Math.max(bottom, block.y + block.h);
  }
  // Blocks so far apart that the span overflows have no size to tell.
  if (left > right || !Number.isFinite(right - left) || !Number.isFinite(bottom - top)) return null;
  return {
    x: left - PICTURE_ROOM,
    y: top - PICTURE_ROOM,
    w: right - left + PICTURE_ROOM * 2,
    h: bottom - top + PICTURE_ROOM * 2,
  };
}

/**
 * A width a person typed, read: a whole number of pixels from 1 to MAX_PICTURE_PIXELS, or null
 * for anything else (empty, a fraction, a negative, a letter, past the limit).
 */
export function readWidth(text: string): number | null {
  if (!/^\d{1,5}$/.test(text.trim())) return null;
  const width = Number(text.trim());
  return width >= 1 && width <= MAX_PICTURE_PIXELS ? width : null;
}

/**
 * Whether a rectangle is one an export may be of: every number finite and each side from 1 to a
 * million board units, as the command's schema holds it.
 */
export function validArea(area: AreaRect): boolean {
  return [area.x, area.y, area.w, area.h].every(Number.isFinite) &&
    area.w >= 1 && area.w <= 1e6 && area.h >= 1 && area.h <= 1e6;
}

/**
 * The endings the dialog writes (`.canvas`, `.png`, `.jpg`, `.svg`, `.pdf`), one or several in a
 * row at the end of a name, in any capitals. Any other dot in a name is part of the name.
 */
const WRITTEN_ENDINGS = /(?:\.(?:canvas|png|jpg|svg|pdf))+$/i;

/**
 * A file name that ends in `extension`: a name that ends in another ending the dialog writes
 * (one or several, `Plan.svg` or `Plan.svg.png`) gets `extension` in their place, a name that
 * already ends in it is kept as typed (capitals included), and a name with no such ending gets it
 * after, so `v1.2 plan` becomes `v1.2 plan.png`. A name that is only an ending (`.svg`) is the
 * `untitled` stem with the extension, and a name with nothing in it stays empty. Dots and spaces
 * at the end of a name are dropped, since Windows does not keep them.
 */
export function nameWithExtension(
  fileName: string,
  extension: string,
  untitled: string = "Untitled",
): string {
  if (fileName.trim() === "") return "";
  const name = fileName.trim().replace(/[. ]+$/, "");
  if (
    name.toLowerCase().endsWith(`.${extension.toLowerCase()}`) && name.length > extension.length + 1
  ) {
    return name;
  }
  const stem = name.replace(WRITTEN_ENDINGS, "").replace(/[. ]+$/, "");
  return `${stem === "" ? untitled : stem}.${extension}`;
}

/**
 * A file path with its name ending in `extension` as `nameWithExtension` says, so choosing
 * another file type keeps the folder and the name a person typed, and the path shows the name that
 * is written.
 */
export function withExtension(path: string, extension: string, untitled?: string): string {
  const trimmed = path.trim();
  const at = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return `${trimmed.slice(0, at + 1)}${
    nameWithExtension(trimmed.slice(at + 1), extension, untitled)
  }`;
}
