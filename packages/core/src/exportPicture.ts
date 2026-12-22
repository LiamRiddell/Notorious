/**
 * @module
 * Exporting a picture of a board, or of blocks on it, as a PNG file (#563, ADR-0179). The core has
 * no canvas, so the window showing the board paints the picture exactly as Copy as image does
 * (ADR-0098, ADR-0142), and the core writes the file through the export worker fenced to the
 * folder the person chose, the same worker and the same fence as every other export.
 *
 * `exportPictureToFolder` is the one function that does it, taking the block ids to paint: a
 * selection is its ids, the whole board is `pictureBlocks` of every block, and a frame is its own
 * id (what a frame holds comes with it), so any later way to name blocks reuses it.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["Block ids"] --> PAINT["Window paints the PNG"]
 *   PAINT --> BYTES["Bytes"]
 *   BYTES -->|"export.write, rendered"| WORKER["Export worker<br/>fenced to the folder"]
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { safeFileName } from "@notorious/model";
import { blockDefinition, inFrameOrder } from "@notorious/model/blocks";
import {
  MAX_PAGE_SIDE,
  MAX_PDF_PAGES,
  pdfOfPictures,
  type PdfPage,
  PdfPictureError,
  type PdfTile,
  type Rect,
} from "./pdfPictures.ts";
import type { PictureLook, RenderedImage } from "@notorious/protocol";
import type { PictureFileType } from "@notorious/protocol/pictureTypes";
import { ownField } from "@notorious/validation";
import { MAX_EXPORT_PICTURE, MAX_PICTURE_BLOCKS } from "@notorious/protocol";
import type { RenderOutcome } from "@notorious/mcp-gateway";
import { decodeBase64 } from "@std/encoding";
import {
  type ExportProgressListener,
  type ExportResult,
  type ExportRun,
  type SpaceProbe,
  writeFilesToFolder,
} from "./exportThread.ts";

/**
 * Paints `blocks` at `scale` in the window showing the board, or says why it cannot.
 */
export type PicturePainter = (
  blocks: readonly string[],
  scale: number,
  area?: Rect,
) => Promise<RenderOutcome>;

/**
 * An export that cannot be made, with the Core API's refusal word for why as its `reason`
 * (`no_board` when no window paints, `missing`, `too_large`, `invalid`), so a caller can tell a
 * refusal from a failure. An InvalidOperationError (`core.picture-refused`).
 */
export class PictureRefusal extends InvalidOperationError {
  readonly reason: string;

  constructor(reason: string, message: string, cause?: unknown) {
    super({
      code: "core.picture-refused",
      message,
      context: { reason },
      ...(cause === undefined ? {} : { cause }),
    });
    this.name = "PictureRefusal";
    this.reason = reason;
  }
}

/**
 * The block ids to paint for the whole board: every block, or, past what one picture takes
 * (MAX_PICTURE_BLOCKS), only the blocks that sit on the board itself, since a block's container
 * paints what it holds. Answers an empty list for an empty board; a board with more top level
 * blocks than one picture takes is refused by name.
 */
export function pictureBlocks(
  blocks: readonly { readonly id: string; readonly parent: string | null }[],
): string[] {
  const everything = blocks.map((block) => block.id);
  if (everything.length <= MAX_PICTURE_BLOCKS) return everything;
  const top = blocks.filter((block) => block.parent === null).map((block) => block.id);
  if (top.length > MAX_PICTURE_BLOCKS) {
    throw new PictureRefusal(
      "invalid",
      `The board has more than ${MAX_PICTURE_BLOCKS} blocks on it; select fewer to export a picture`,
    );
  }
  return top;
}

/**
 * The block ids a command named for a picture, or null for the whole board. The command's schema
 * has checked them; a value of any other shape (never a list of text) is read as none named.
 */
export function pictureSelection(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = value.filter((id): id is string => typeof id === "string");
  return ids.length === 0 ? null : ids;
}

/**
 * The look a command named (#236): its theme and its background when each is one the protocol
 * lists, else left out, the screen's and the board's.
 */
export function pictureLook(input: unknown): PictureLook {
  const theme = ownField(input, "theme");
  const background = ownField(input, "background");
  return {
    ...(theme === "light" || theme === "dark" ? { theme } : {}),
    ...(background === "board" || background === "transparent" ? { background } : {}),
    // The comment pins only when asked, as the reference whiteboard's export (#208).
    ...(ownField(input, "comments") === true ? { comments: true } : {}),
  };
}

/**
 * The scale a command named, 1, 2, 3 or 4 pixels a board unit, else 2.
 */
export function pictureScale(value: unknown): number {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : 2;
}

/**
 * Whether `bytes` begin as a file of `type`: the PNG signature, or a JPEG's start of image.
 */
export function startsAs(bytes: Uint8Array, type: PictureFileType): boolean {
  const start = type === "png" ? [0x89, 0x50, 0x4e, 0x47] : [0xff, 0xd8, 0xff];
  return start.every((byte, at) => bytes[at] === byte);
}

/**
 * The PNG file name a picture is saved under: the one the person typed in the Save dialog, which
 * the command has checked, else the board's name made safe for any system, ending in `.png`.
 */
export function pictureFileName(
  boardName: string,
  requested: string | null,
  type: PictureFileType = "png",
): string {
  if (requested !== null && new RegExp(`\\.${type}$`, "i").test(requested)) return requested;
  return safeFileName(boardName, `.${type}`, new Set());
}

/**
 * The bytes of a painted picture, or a refusal naming why a window's answer cannot be written: a
 * file past what one export writes, or base64 that does not decode.
 */
export function pictureBytes(image: RenderedImage): Uint8Array {
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(image.data);
  } catch (error) {
    throw new PictureRefusal("invalid", "The window sent a picture that could not be read", error);
  }
  if (bytes.byteLength > MAX_EXPORT_PICTURE) {
    throw new PictureRefusal(
      "too_large",
      "The picture is past 12 MB; select fewer blocks or choose a lower scale",
    );
  }
  return bytes;
}

/**
 * The picture a window answered, or a PictureRefusal naming why there is none: the window's own
 * refusal, or an answer that is no picture.
 */
export function paintedImage(outcome: RenderOutcome): RenderedImage {
  if (!outcome.ok) throw new PictureRefusal(outcome.code, outcome.message);
  if (!("image" in outcome)) {
    throw new PictureRefusal("invalid", "The window answered no picture");
  }
  return outcome.image;
}

/**
 * A sentence saying the picture was scaled down to fit 8,192 pixels, or undefined when it was not.
 */
export function scaledNote(
  image: Pick<RenderedImage, "scaledDown" | "width" | "height">,
): string | undefined {
  return image.scaledDown
    ? `Scaled down to ${image.width} by ${image.height} pixels to fit 8,192`
    : undefined;
}

/**
 * What painting and writing one picture needs.
 */
export interface PictureExport {
  /**
   * The folder written into, resolved and confirmed (the caller's job, since the dialog is the
   * core's).
   */
  readonly folder: string;
  readonly boardName: string;
  readonly fileName: string | null;
  readonly blocks: readonly string[];
  readonly scale: number;
  readonly paint: PicturePainter;
  /**
   * The file type: a PNG when left out (#1735).
   */
  readonly type?: PictureFileType;
  /**
   * Only this part of the board is painted (#1735); the blocks' own bounds when left out.
   */
  readonly area?: Rect;
  readonly progress?: ExportProgressListener;
  /**
   * The export a person may cancel: nothing is written once it is canceled (the write itself, a
   * few milliseconds of one whole file, is never cut).
   */
  readonly run?: ExportRun | null;
  /**
   * Where the free space of the folder's drive is asked before the file is written (#1381).
   */
  readonly space?: SpaceProbe;
}

/**
 * Paints `blocks` through the window and writes the PNG into `folder` without replacing anything
 * there: a taken name gets the next number. Refuses with a PictureRefusal when there is nothing
 * to paint or the window cannot; a full disk or a vanished folder fails in the worker's words,
 * with nothing cut short left under the picture's name.
 */
export async function exportPictureToFolder(request: PictureExport): Promise<ExportResult> {
  if (request.blocks.length === 0) {
    throw new PictureRefusal(
      "missing",
      `${request.boardName} has no blocks to export as a picture`,
    );
  }
  const image = paintedImage(await request.paint(request.blocks, request.scale, request.area));
  const rendered = pictureBytes(image);
  // A window that answers a PNG for a JPEG, or anything else, is refused rather than saved under a
  // name that says otherwise.
  if (!startsAs(rendered, request.type ?? "png")) {
    throw new PictureRefusal("invalid", "The window answered a picture of another file type");
  }
  const name = pictureFileName(request.boardName, request.fileName, request.type);
  const result = await writeFilesToFolder(
    [{ name, rendered }],
    request.folder,
    request.progress,
    {
      ...(request.space === undefined ? {} : { space: request.space }),
      ...(request.run === undefined ? {} : { run: request.run }),
    },
  );
  const note = scaledNote(image);
  return note === undefined ? result : { ...result, note };
}

/**
 * What a block is to the PDF's pages: its id, its frame, its place and its place in the order of
 * frames.
 */
export interface PageBlock {
  readonly id: string;
  readonly kind: string;
  readonly parent: string | null;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly frameOrder?: string;
}

/**
 * The room round a page's blocks, in board units, as a picture leaves round its own.
 */
export const PAGE_PADDING = 16;

/**
 * The most tiles one page is painted in; past it the page is painted smaller.
 */
export const MAX_PAGE_TILES = 64;

/**
 * The part of the board page `ids` shows: the blocks and what they hold at any depth, with
 * PAGE_PADDING round them, in board units; null when none of them has a place that is a number.
 */
export function pageArea(blocks: readonly PageBlock[], ids: readonly string[]): Rect | null {
  const taken = new Set(ids);
  // What the page's frames hold, at any depth: a child of a taken block is taken, until no more.
  for (let grew = true; grew;) {
    grew = false;
    for (const block of blocks) {
      if (block.parent !== null && taken.has(block.parent) && !taken.has(block.id)) {
        taken.add(block.id);
        grew = true;
      }
    }
  }
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const block of blocks) {
    if (!taken.has(block.id) || ![block.x, block.y, block.w, block.h].every(Number.isFinite)) {
      continue;
    }
    left = Math.min(left, block.x);
    top = Math.min(top, block.y);
    right = Math.max(right, block.x + block.w);
    bottom = Math.max(bottom, block.y + block.h);
  }
  if (!Number.isFinite(left)) return null;
  return {
    x: left - PAGE_PADDING,
    y: top - PAGE_PADDING,
    w: right - left + PAGE_PADDING * 2,
    h: bottom - top + PAGE_PADDING * 2,
  };
}

/**
 * The tiles a page of `area` is painted in at `scale`, each at most MAX_PAGE_SIDE pixels a side,
 * left to right and then down, and the scale they are painted at: lower than asked when more than
 * MAX_PAGE_TILES would be needed. One tile, the whole area, when it fits in one picture.
 */
export function pageTiles(area: Rect, scale: number): { tiles: Rect[]; scale: number } {
  const fitting = Math.min(
    scale,
    MAX_PAGE_SIDE * Math.sqrt(MAX_PAGE_TILES) / Math.max(area.w, area.h),
  );
  const side = MAX_PAGE_SIDE / fitting;
  const tiles: Rect[] = [];
  for (let y = 0; y < area.h; y += side) {
    for (let x = 0; x < area.w; x += side) {
      tiles.push({
        x: area.x + x,
        y: area.y + y,
        w: Math.min(side, area.w - x),
        h: Math.min(side, area.h - y),
      });
    }
  }
  return { tiles, scale: fitting };
}

/**
 * The pages of a PDF (#236, ADR-0206), each the block ids one picture paints. Each frame named is
 * a page, in the board's order of frames; the named blocks no named frame holds share one last
 * page. With none named, each frame on the board's own level is a page, and a board with no frame
 * is one page of every block. A frame holds what is inside it at any depth, so a nested frame is on
 * its frame's page and is a page of its own only when named on its own.
 */
export function pdfPages(
  blocks: readonly PageBlock[],
  named: readonly string[] | null,
): string[][] {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const frames = (block: PageBlock | undefined) =>
    block !== undefined && blockDefinition(block.kind)?.fields.framing === true;
  const pool = named === null
    ? blocks.filter((block) => frames(block) && !frames(byId.get(block.parent ?? "")))
    : named.flatMap((id) => byId.get(id) ?? []);
  const chosen = new Set(pool.map((block) => block.id));
  // A block inside a chosen frame, at any depth, is on that frame's page.
  const inside = (block: PageBlock): boolean => {
    const seen = new Set<string>();
    for (let at = block.parent; at !== null && !seen.has(at); at = byId.get(at)?.parent ?? null) {
      if (chosen.has(at) && frames(byId.get(at))) return true;
      seen.add(at);
    }
    return false;
  };
  const pageFrames = inFrameOrder(pool.filter((block) => frames(block) && !inside(block)));
  const loose = pool.filter((block) => !frames(block) && !inside(block)).map((block) => block.id);
  const pages = pageFrames.map((frame) => [frame.id]);
  if (loose.length > 0) pages.push(loose);
  if (pages.length === 0 && named === null && blocks.length > 0) {
    pages.push(pictureBlocks(blocks));
  }
  return pages;
}

/**
 * The PDF file name a document is saved under: the one typed in the Save dialog, which the command
 * has checked, else the board's name made safe, ending in `.pdf`.
 */
export function pdfFileName(boardName: string, requested: string | null): string {
  if (requested !== null && /\.pdf$/i.test(requested)) return requested;
  return safeFileName(boardName, ".pdf", new Set());
}

/**
 * What painting and writing a PDF needs: a picture's request with its pages in place of its blocks.
 */
export interface PdfExport extends Omit<PictureExport, "blocks"> {
  readonly pages: readonly (readonly string[])[];
  /**
   * The part of the board each page shows, or null to let the window find it; a page larger than
   * one picture is painted in tiles (#236).
   */
  readonly areas?: readonly (Rect | null)[];
}

/**
 * Paints each page through the window, one after another, and writes them as one PDF into
 * `folder` without replacing anything there (#236, ADR-0206). Refuses with a PictureRefusal for
 * no pages, too many, a page the window cannot paint, or a picture past what a PDF page takes;
 * the done line says when pages were scaled down to fit.
 */
export async function exportPdfToFolder(request: PdfExport): Promise<ExportResult> {
  const pdf = await paintPdf(request);
  const name = pdfFileName(request.boardName, request.fileName);
  const result = await writeFilesToFolder(
    [{ name, rendered: pdf.bytes }],
    request.folder,
    request.progress,
    {
      ...(request.space === undefined ? {} : { space: request.space }),
      ...(request.run === undefined ? {} : { run: request.run }),
    },
  );
  const note = scaledPagesNote(pdf.scaledDown);
  return note === undefined ? result : { ...result, note };
}

/**
 * A PDF painted page by page: its bytes, and how many pages the window scaled down to fit.
 */
export interface PaintedPdf {
  readonly bytes: Uint8Array;
  readonly pages: number;
  readonly scaledDown: number;
}

/**
 * Paints each of `request.pages` through the window, one after another, and puts them into one
 * PDF titled with the board's name (#236). Refuses with a PictureRefusal for no pages, more than
 * MAX_PDF_PAGES, a page the window cannot paint, or a picture no PDF page takes.
 */
export async function paintPdf(
  request: Pick<PdfExport, "boardName" | "pages" | "areas" | "scale" | "paint">,
): Promise<PaintedPdf> {
  if (request.pages.length === 0) {
    throw new PictureRefusal("missing", `${request.boardName} has no blocks to export as a PDF`);
  }
  if (request.pages.length > MAX_PDF_PAGES) {
    throw new PictureRefusal(
      "too_large",
      `A PDF holds at most ${MAX_PDF_PAGES} pages; select fewer frames`,
    );
  }
  const pictures: PdfPage[] = [];
  let scaledDown = 0;
  for (const [index, page] of request.pages.entries()) {
    const area = request.areas?.[index] ?? null;
    // A page that fits one picture is painted whole, as a PNG is; a larger one in tiles.
    if (area === null || Math.max(area.w, area.h) * request.scale <= MAX_PAGE_SIDE) {
      const image = paintedImage(await request.paint(page, request.scale));
      if (image.scaledDown) scaledDown++;
      pictures.push({ png: pictureBytes(image), scale: image.scale });
      continue;
    }
    const plan = pageTiles(area, request.scale);
    if (plan.scale < request.scale) scaledDown++;
    const tiles: PdfTile[] = [];
    for (const tile of plan.tiles) {
      const image = paintedImage(await request.paint(page, plan.scale, tile));
      tiles.push({ ...tile, x: tile.x - area.x, y: tile.y - area.y, png: pictureBytes(image) });
    }
    pictures.push({ tiles, width: area.w, height: area.h });
  }
  try {
    const bytes = await pdfOfPictures(pictures, request.boardName);
    return { bytes, pages: pictures.length, scaledDown };
  } catch (error) {
    if (!(error instanceof PdfPictureError)) throw error;
    throw new PictureRefusal("invalid", `The PDF could not be made: ${error.message}`);
  }
}

/**
 * A sentence saying how many pages were scaled down to fit 8,192 pixels, or undefined for none.
 */
export function scaledPagesNote(scaledDown: number): string | undefined {
  if (scaledDown === 0) return undefined;
  const pages = scaledDown === 1 ? "One page was" : `${scaledDown} pages were`;
  return `${pages} painted at a lower scale to fit`;
}
