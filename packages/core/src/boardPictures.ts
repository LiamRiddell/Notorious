/**
 * @module
 * Every picture a board gives out: a PNG or a JPEG of the whole board, of blocks, or of an area a
 * person drew, a PDF of its frames or of that area, and the board's own SVG (#236, #563, #1735,
 * ADR-0513). A person's Export writes the file into the folder they chose, and an agent's
 * `board.export.image`, `board.export.pdf` and `board.export.svg` answer the same picture without
 * writing one; both ask the window showing the board to paint, since the core has no canvas.
 *
 * What a request may name is read here, as everything from outside: an `area` is a rectangle the
 * schema bounds and the board must hold some of (an area outside every block is refused `missing`
 * in plain words); a `width` and a `scale` are two ways to say one size, never both; a JPEG holds
 * no transparency, so a transparent one is refused rather than painted black.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["Person's Export, or an agent's command"] --> READ["Read: area, width, type, look"]
 *   READ --> PICK["Blocks in the area, with the frames round them"]
 *   PICK --> WINDOW["Window paints a slice a frame: PNG, JPEG, page tiles or SVG"]
 *   WINDOW -->|"a person's"| WORKER["Export worker, fenced to the folder"]
 *   WINDOW -->|"an agent's"| ANSWER["The picture as the answer"]
 * ```
 */
import { check } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { encodeBase64 } from "@std/encoding";
import {
  EXPORT_IMAGE_INPUT,
  EXPORT_PDF_INPUT,
  EXPORT_SVG_INPUT,
  IMAGE_SCALES,
} from "@notorious/commands";
import type { RenderOutcome } from "@notorious/mcp-gateway";
import { safeFileName } from "@notorious/model";
import { turnedBounds } from "@notorious/model/blocks";
import { MAX_RENDERED_IMAGE, PICTURE_AREA } from "@notorious/protocol";
import type { PictureLook } from "@notorious/protocol";
import type { PictureFileType } from "@notorious/protocol/pictureTypes";
import { COPY_IMAGE_COMMAND, type ImageRequests } from "./imageRequests.ts";
import {
  exportPdfToFolder,
  exportPictureToFolder,
  pageArea,
  type PageBlock,
  paintPdf,
  pdfPages,
  pictureBlocks,
  pictureLook,
  PictureRefusal,
} from "./exportPicture.ts";
import type {
  ExportProgressListener,
  ExportResult,
  ExportRun,
  SpaceProbe,
} from "./exportThread.ts";
import { writeFilesToFolder } from "./exportThread.ts";
import type { Rect } from "./pdfPictures.ts";

/**
 * A block as the board stores it, with the turn its bounds are read through.
 */
export interface StoredBlock extends PageBlock {
  readonly rotation?: number;
}

/**
 * What the picture exports need of the core.
 */
export interface PictureHost {
  readonly images: Pick<ImageRequests, "request" | "requestSvg">;
  /**
   * The board's blocks as stored.
   */
  blocks(board: string): Promise<readonly StoredBlock[]>;
  /**
   * Runs `run` once a window can paint `board`, or answers `refuse`'s result.
   */
  painted<Result>(
    board: string,
    vault: string | null,
    run: () => Promise<Result>,
    refuse: (code: "no_board" | "rate_limited", message: string) => Result,
  ): Promise<Result>;
  /**
   * Remembers a folder an export wrote, so Show in File Explorer may open it.
   */
  wrote(result: ExportResult): ExportResult;
  readonly progress: ExportProgressListener;
  readonly space: SpaceProbe;
}

/**
 * What a request asks of a picture beyond its blocks (#1735): the part of the board, a width in
 * pixels in place of a scale, and the file type.
 */
export interface PictureAsk {
  readonly area: Rect | null;
  readonly width: number | null;
  readonly type: PictureFileType;
}

/**
 * No area, no width, a PNG: a picture of the blocks at the scale given.
 */
export const PLAIN_PICTURE: PictureAsk = Object.freeze({ area: null, width: null, type: "png" });

/**
 * The area a command named, or null for none or for anything that is not a rectangle of the
 * schema's bounds (a corner within a billion of the origin, sides from 1 to a million).
 */
export function readArea(value: unknown): Rect | null {
  const read = check(PICTURE_AREA, value, "area");
  return read.ok ? read.value : null;
}

/**
 * The width in pixels a command named, a whole number from 1 to 8,192, or null for none.
 */
export function readWidth(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 8_192
    ? value
    : null;
}

/**
 * What a picture is asked for, from the fields a command read: refused by name when both a scale
 * and a width are named, or a JPEG is asked for on no background.
 */
export function pictureAsk(
  fields: {
    readonly area?: unknown;
    readonly width?: unknown;
    readonly scale?: unknown;
    readonly type?: unknown;
    readonly background?: unknown;
  },
): PictureAsk {
  const width = readWidth(fields.width);
  // An argument that is given and is no good is refused, never read as none: a person who chose a
  // small area must not be handed the whole board's picture.
  const given = (value: unknown): boolean => value !== undefined && value !== null;
  if (given(fields.area) && readArea(fields.area) === null) {
    throw new PictureRefusal(
      "invalid",
      "The area is not a rectangle of 1 to 1,000,000 board units a side",
    );
  }
  if (given(fields.width) && width === null) {
    throw new PictureRefusal(
      "invalid",
      "The width must be a whole number of pixels from 1 to 8,192",
    );
  }
  if (given(fields.type) && fields.type !== "png" && fields.type !== "jpg") {
    throw new PictureRefusal("invalid", "The file type must be png or jpg");
  }
  if (width !== null && fields.scale !== undefined) {
    throw new PictureRefusal("invalid", "Name a scale or a width in pixels, not both");
  }
  const type = fields.type === "jpg" ? "jpg" : "png";
  if (type === "jpg" && fields.background === "transparent") {
    throw new PictureRefusal(
      "invalid",
      "A JPEG has no transparency: choose a PNG, or the board's background",
    );
  }
  return { area: readArea(fields.area), width, type };
}

/**
 * Whether a block's drawn box (its turn counted) shares any room with `area`.
 */
function reaches(block: StoredBlock, area: Rect): boolean {
  if (![block.x, block.y, block.w, block.h].every(Number.isFinite)) return false;
  const box = turnedBounds(block, block.rotation ?? 0);
  return box.x < area.x + area.w && box.x + box.w > area.x &&
    box.y < area.y + area.h && box.y + box.h > area.y;
}

/**
 * The ids to paint for `named` blocks (the whole board when null) inside `area` (everywhere when
 * null): each block that reaches the area, with the frames round it so a frame's clip and name
 * come too. A board past what one picture takes keeps only its top level blocks, which paint what
 * they hold. An area that reaches no block is refused `missing`, a board with none the same.
 */
export function idsToPaint(
  blocks: readonly StoredBlock[],
  named: readonly string[] | null,
  area: Rect | null,
): string[] {
  const wanted = named === null ? null : new Set(named);
  const pool = wanted === null ? blocks : blocks.filter((block) => wanted.has(block.id));
  if (area === null) {
    return named === null ? pictureBlocks(pool) : [...named];
  }
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const kept = new Map<string, StoredBlock>();
  for (const block of pool) {
    if (!reaches(block, area)) continue;
    // The block and every frame above it, once each; a loop in the frames is walked once.
    for (let at: StoredBlock | undefined = block; at !== undefined && !kept.has(at.id);) {
      kept.set(at.id, at);
      at = at.parent === null ? undefined : byId.get(at.parent);
    }
  }
  if (kept.size === 0) {
    throw new PictureRefusal(
      "missing",
      "The area holds none of the board's blocks: draw it over some blocks",
    );
  }
  return pictureBlocks([...kept.values()]);
}

/**
 * The look an input names, `theme` and `background` only when it names them (what the window
 * reads).
 */
function lookOf(input: { readonly theme?: unknown; readonly background?: unknown }): PictureLook {
  return pictureLook(input);
}

/**
 * Turns a refusal the painting threw into the outcome an agent is answered, and anything else on.
 */
function refusedOutcome(error: unknown): RenderOutcome {
  // A board that vanished or a vault that closed mid-picture is the refusal `no_board`, logged.
  if (!(error instanceof PictureRefusal)) {
    return loggedFallback(
      error,
      {
        ok: false,
        code: "no_board",
        message: "the board could not be read",
      } satisfies RenderOutcome,
      "core",
    );
  }
  const code = error.reason === "missing" || error.reason === "too_large"
    ? error.reason
    : "invalid";
  return { ok: false, code, message: error.message };
}

/**
 * Answers `board.export.image` (#563, #1735): the PNG or JPEG of the blocks named or of the board,
 * of an area when one is named, at a scale or a width.
 */
export async function agentImage(
  host: PictureHost,
  board: string,
  input: unknown,
  vault: string | null,
  visible?: readonly string[],
): Promise<RenderOutcome> {
  const read = check(EXPORT_IMAGE_INPUT, input, "arguments");
  // The input is read again here, as everything from outside, before any window is asked.
  if (!read.ok) {
    return { ok: false, code: "invalid", message: `${read.problem.path} ${read.problem.message}` };
  }
  try {
    const ask = pictureAsk(read.value);
    return await host.painted(board, vault, async (): Promise<RenderOutcome> => {
      const blocks = idsToPaint(await host.blocks(board), read.value.blocks ?? null, ask.area);
      if (blocks.length === 0) {
        return { ok: false, code: "missing", message: "the board has no blocks to paint" };
      }
      return await host.images.request(
        COPY_IMAGE_COMMAND,
        board,
        {
          blocks,
          scale: read.value.scale ?? IMAGE_SCALES.default,
          ...lookOf(read.value),
          ...(ask.area === null ? {} : { area: ask.area }),
        },
        visible,
        { ...(ask.width === null ? {} : { width: ask.width }), type: ask.type },
      );
    }, (code, message) => ({ ok: false, code, message }));
  } catch (error) {
    return refusedOutcome(error);
  }
}

/**
 * Answers `board.export.svg` (#1735): the blocks named or the board drawn as one SVG, of an area
 * when one is named.
 */
export async function agentSvg(
  host: PictureHost,
  board: string,
  input: unknown,
  vault: string | null,
  visible?: readonly string[],
): Promise<RenderOutcome> {
  const read = check(EXPORT_SVG_INPUT, input, "arguments");
  if (!read.ok) {
    return { ok: false, code: "invalid", message: `${read.problem.path} ${read.problem.message}` };
  }
  try {
    const area = readArea(read.value.area);
    return await host.painted(board, vault, async (): Promise<RenderOutcome> => {
      const blocks = idsToPaint(await host.blocks(board), read.value.blocks ?? null, area);
      return await host.images.requestSvg(
        board,
        blocks,
        lookOf(read.value),
        area ?? undefined,
        visible,
      );
    }, (code, message) => ({ ok: false, code, message }));
  } catch (error) {
    return refusedOutcome(error);
  }
}

/**
 * The pages of a PDF and the part of the board each shows: one page of the area when one is named,
 * else a page for each frame (#236).
 */
export function pdfPlan(
  blocks: readonly StoredBlock[],
  named: readonly string[] | null,
  area: Rect | null,
): { pages: string[][]; areas: (Rect | null)[] } {
  if (area !== null) return { pages: [idsToPaint(blocks, named, area)], areas: [area] };
  const pages = pdfPages(blocks, named);
  return { pages, areas: pages.map((page) => pageArea(blocks, page)) };
}

/**
 * Answers `board.export.pdf` (#236, #1735): a page for each frame, or one page of an area.
 */
export async function agentPdf(
  host: PictureHost,
  board: string,
  boardName: string,
  input: unknown,
  vault: string | null,
  visible?: readonly string[],
): Promise<RenderOutcome> {
  const read = check(EXPORT_PDF_INPUT, input, "arguments");
  if (!read.ok) {
    return { ok: false, code: "invalid", message: `${read.problem.path} ${read.problem.message}` };
  }
  try {
    return await host.painted(board, vault, async (): Promise<RenderOutcome> => {
      const plan = pdfPlan(
        await host.blocks(board),
        read.value.blocks ?? null,
        readArea(read.value.area),
      );
      const pdf = await paintPdf({
        boardName,
        pages: plan.pages,
        areas: plan.areas,
        scale: read.value.scale ?? IMAGE_SCALES.default,
        paint: (painted, at, area) =>
          host.images.request(COPY_IMAGE_COMMAND, board, {
            blocks: painted,
            scale: at,
            ...lookOf(read.value),
            ...(area === undefined ? {} : { area }),
          }, visible),
      });
      // A PDF past what a tool result carries is refused, not cut.
      const data = encodeBase64(pdf.bytes);
      if (data.length > MAX_RENDERED_IMAGE) {
        return {
          ok: false,
          code: "too_large",
          message: "the PDF is past 16 MB; name fewer frames",
        };
      }
      return { ok: true, document: { data, pages: pdf.pages, scaledDown: pdf.scaledDown } };
    }, (code, message) => ({ ok: false, code, message }));
  } catch (error) {
    return refusedOutcome(error);
  }
}

/**
 * What writing a picture, a PDF or an SVG into a folder needs.
 */
export interface FileExport {
  readonly board: string;
  /**
   * The vault the board is in, for a render window to open when none shows the board.
   */
  readonly vault: string | null;
  readonly boardName: string;
  /**
   * The folder written into, resolved and confirmed.
   */
  readonly folder: string;
  readonly fileName: string | null;
  readonly blocks: readonly string[] | null;
  readonly scale: number;
  readonly look: PictureLook;
  readonly ask: PictureAsk;
  /**
   * The export a person may cancel, or null for one nobody can (an agent's pictures).
   */
  readonly run?: ExportRun | null;
}

/**
 * Writes the board's PNG or JPEG into the folder (#563, #1735), painted by the window.
 */
export async function exportPictureFile(
  host: PictureHost,
  request: FileExport,
): Promise<ExportResult> {
  return await host.painted(request.board, request.vault, async () => {
    const ids = idsToPaint(await host.blocks(request.board), request.blocks, request.ask.area);
    // The blocks the area reaches are painted by the window; the export worker writes the file.
    return host.wrote(
      await exportPictureToFolder({
        folder: request.folder,
        boardName: request.boardName,
        fileName: request.fileName,
        blocks: ids,
        scale: request.scale,
        type: request.ask.type,
        paint: (painted, at, area) =>
          host.images.request(
            COPY_IMAGE_COMMAND,
            request.board,
            {
              blocks: painted,
              scale: at,
              ...request.look,
              ...(area === undefined ? {} : { area }),
            },
            undefined,
            {
              ...(request.ask.width === null ? {} : { width: request.ask.width }),
              type: request.ask.type,
              signal: request.run?.signal ?? null,
            },
          ),
        ...(request.ask.area === null ? {} : { area: request.ask.area }),
        progress: host.progress,
        space: host.space,
        ...(request.run === undefined ? {} : { run: request.run }),
      }),
    );
  }, refuseByThrowing);
}

/**
 * Writes the board's PDF into the folder (#236, #1735): a page for each frame, or one of an area.
 */
export async function exportPdfFile(host: PictureHost, request: FileExport): Promise<ExportResult> {
  return await host.painted(request.board, request.vault, async () => {
    const plan = pdfPlan(await host.blocks(request.board), request.blocks, request.ask.area);
    // A page for each frame, or one page of the area, each painted by the window.
    return host.wrote(
      await exportPdfToFolder({
        folder: request.folder,
        boardName: request.boardName,
        fileName: request.fileName,
        pages: plan.pages,
        areas: plan.areas,
        scale: request.scale,
        paint: (painted, at, area) =>
          host.images.request(
            COPY_IMAGE_COMMAND,
            request.board,
            {
              blocks: painted,
              scale: at,
              ...request.look,
              ...(area === undefined ? {} : { area }),
            },
            undefined,
            { signal: request.run?.signal ?? null },
          ),
        progress: host.progress,
        space: host.space,
        ...(request.run === undefined ? {} : { run: request.run }),
      }),
    );
  }, refuseByThrowing);
}

/**
 * The SVG file name an export is saved under: the one typed in the Save dialog, which the command
 * has checked, else the board's name made safe for any system, ending in `.svg`.
 */
export function svgFileName(boardName: string, requested: string | null): string {
  if (requested !== null && /\.svg$/i.test(requested)) return requested;
  return safeFileName(boardName, ".svg", new Set());
}

/**
 * Writes the board's SVG picture into the folder (#1735), drawn by the window. Nothing there is
 * replaced; a drive without room, or a folder that went away, fails in the export worker's words.
 */
export async function exportSvgFile(
  host: PictureHost,
  request: FileExport,
): Promise<ExportResult> {
  return await host.painted(request.board, request.vault, async () => {
    const ids = idsToPaint(await host.blocks(request.board), request.blocks, request.ask.area);
    const outcome = await host.images.requestSvg(
      request.board,
      ids,
      request.look,
      request.ask.area ?? undefined,
      undefined,
      request.run?.signal ?? null,
    );
    if (!outcome.ok) throw new PictureRefusal(outcome.code, outcome.message);
    if (!("file" in outcome)) throw new PictureRefusal("invalid", "The window answered no SVG");
    return host.wrote(
      await writeFilesToFolder(
        [{ name: svgFileName(request.boardName, request.fileName), text: outcome.file.text }],
        request.folder,
        host.progress,
        { space: host.space, ...(request.run === undefined ? {} : { run: request.run }) },
      ),
    );
  }, refuseByThrowing);
}

/**
 * Refuses an export the way a person's export does: by throwing the refusal.
 */
function refuseByThrowing(code: "no_board" | "rate_limited", message: string): never {
  throw new PictureRefusal(code, message);
}
