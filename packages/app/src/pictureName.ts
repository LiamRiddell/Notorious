/**
 * @module
 * What a picture of the board is named and where a frame is drawn, for Export as image (#236)
 * and the frames the board controller reads.
 */
import type { Rect, SceneBlock } from "@notorious/canvas";
import { FRAME } from "@notorious/model/blocks";
import type { ExportPicture } from "./store/appStore.ts";

/**
 * What the page says when an export of the selection (a picture, #236, or Markdown and CSV, #2612)
 * finds nothing selected.
 */
export const SELECT_TO_EXPORT_IMAGE = "Select items to export";

/**
 * Whether the format is of the board's own files, which open the dialog with nothing selected: the
 * Markdown files and CSV tables of the whole board, and its JSON Canvas file (#3855). A picture or
 * a diagram is of blocks, so it needs some.
 */
export function opensOnWholeBoard(format: ExportPicture["format"]): boolean {
  return format === "markdown" || format === "csv" || format === "canvas";
}

/**
 * What the export dialog opens on for `request`, given the blocks selected: the blocks named, else
 * the selection, with the file named after the frame when it shows one named frame. A format of the
 * board's own files opens with no blocks too, and then exports the whole board; any other format
 * with nothing to show is null, for the page to say so and open nothing.
 */
export function exportPictureFor(
  request: { readonly blocks: readonly string[] | null; readonly format?: ExportPicture["format"] },
  selection: readonly string[],
  scene: { block(id: string): SceneBlock | undefined } | null,
): ExportPicture | null {
  const blocks = request.blocks ?? selection;
  if (blocks.length === 0 && !opensOnWholeBoard(request.format)) return null;
  return {
    blocks: [...blocks],
    name: pictureName(blocks, scene),
    ...(request.format === undefined ? {} : { format: request.format }),
  };
}

/**
 * The name a picture's file starts with (#236): the frame's name when the picture shows one frame
 * with a name, else null for the board's.
 */
export function pictureName(
  blocks: readonly string[],
  scene: { block(id: string): SceneBlock | undefined } | null,
): string | null {
  if (blocks.length !== 1) return null;
  const block = scene?.block(blocks[0] ?? "");
  if (block === undefined || block.kind !== FRAME.kind) return null;
  const name = block.title.trim();
  return name === "" ? null : name;
}

/**
 * Where `block` is drawn when it is a frame, or undefined for any other block or none.
 */
export function frameRectOf(block: SceneBlock | undefined): Rect | undefined {
  return block?.kind === FRAME.kind
    ? { x: block.x, y: block.y, w: block.w, h: block.h }
    : undefined;
}
