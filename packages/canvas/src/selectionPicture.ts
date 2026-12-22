/**
 * @module
 * The pictures an export makes of blocks off screen beyond the PNG Copy as image paints (#1735,
 * ADR-0513): a PNG or a JPEG of a part of the board at a scale or a width in pixels, and the same
 * blocks drawn as one SVG. All of them go through the one `SelectionPainter`, a slice a frame, so
 * the page keeps its frame budget while a board of thousands of blocks is painted; a JPEG and a PNG
 * are encoded by the browser off the main thread, and an SVG is built from the painter's calls on a
 * recording context (`svgContext.ts`).
 *
 * ```mermaid
 * flowchart LR
 *   SOURCE["Blocks, paths, theme"] --> AREA["area: asked, or bounds + 16"]
 *   AREA --> SCALE["scale, or width / area width, at most 8,192 a side"]
 *   SCALE --> PAINTER["SelectionPainter: a slice a frame"]
 *   PAINTER -->|"OffscreenCanvas"| RASTER["convertToBlob: PNG or JPEG"]
 *   PAINTER -->|"SvgContext"| VECTOR["svg(): paths, text, embedded pictures"]
 * ```
 */
import { fallbackWhenExpected } from "@notorious/validation/errors";
import type { Rect } from "./camera.ts";
import { loadFontsForText } from "./fontWidths.ts";
import {
  blocksBounds,
  fontUses,
  IMAGE_PADDING,
  type ImageCanvas,
  type ImageSize,
  imageSize,
  type ImageSource,
  MAX_IMAGE_SIDE,
  offscreenCanvas,
  SelectionPainter,
} from "./selectionImage.ts";
import { MAX_SVG_CHARACTERS, SvgContext, type TextMeasure } from "./svgContext.ts";

/**
 * The widest or tallest an SVG picture is shown, in pixels: what an answer to an agent holds.
 */
export const MAX_SVG_SIDE = 100_000;

/**
 * The longest side a picture embedded in an SVG keeps, in pixels: larger ones are drawn smaller.
 */
export const MAX_EMBEDDED_SIDE = MAX_IMAGE_SIDE;

/**
 * The file types a raster picture is made as: a PNG, or a JPEG, which holds no transparency.
 */
export type PictureFileType = "png" | "jpg";

/**
 * What a raster picture is made with.
 */
export interface PictureOptions {
  /**
   * Pixels a board unit; 2 when left out. Ignored when `width` is given.
   */
  readonly scale?: number;
  /**
   * The picture's width in pixels, in place of a scale: the scale is this over the area's width.
   */
  readonly width?: number | null;
  /**
   * Only this part of the board, in board units, with no room round it; the blocks' bounds and
   * IMAGE_PADDING round them when null or left out.
   */
  readonly area?: Rect | null;
  /**
   * A PNG, or a JPEG, which is painted on the board's color whatever the source says.
   */
  readonly type?: PictureFileType;
  /**
   * Aborted when the person cancels the export: the painting stops and answers null.
   */
  readonly signal?: AbortSignal | null;
  readonly nextFrame: () => Promise<void>;
  readonly canvas?: (width: number, height: number) => ImageCanvas | null;
}

/**
 * The part of the board a picture shows: the one asked for, else the blocks' bounds and the room
 * round them; null for no blocks.
 */
export function exportArea(source: ImageSource, asked: Rect | null | undefined): Rect | null {
  if (asked !== undefined && asked !== null) return asked;
  const bounds = blocksBounds(source.blocks);
  if (bounds === null) return null;
  return {
    x: bounds.x - IMAGE_PADDING,
    y: bounds.y - IMAGE_PADDING,
    w: bounds.w + IMAGE_PADDING * 2,
    h: bounds.h + IMAGE_PADDING * 2,
  };
}

/**
 * The size of a picture of `area`: at the scale asked, or the scale that makes it `width` pixels
 * across, lowered so the longest side is at most MAX_IMAGE_SIDE.
 */
export function sizeOfPicture(
  area: Rect,
  options: Pick<PictureOptions, "scale" | "width">,
): ImageSize {
  const wide = options.width;
  const scale = wide !== undefined && wide !== null && wide > 0 && area.w > 0
    ? wide / area.w
    : options.scale;
  return imageSize(area, scale, 0);
}

/**
 * A PNG or a JPEG of `source`, painted a slice a frame, with its size; null for no blocks, or
 * where the page has no off-screen canvas that makes the type asked.
 */
export async function selectionPicture(
  source: ImageSource,
  options: PictureOptions,
): Promise<{ readonly blob: Blob; readonly size: ImageSize } | null> {
  const area = exportArea(source, options.area);
  if (area === null) return null;
  const size = sizeOfPicture(area, options);
  const canvas = (options.canvas ?? offscreenCanvas)(size.width, size.height);
  const jpeg = options.type === "jpg";
  // A JPEG holds no transparency: the board's color is painted behind the blocks.
  const painted = jpeg && source.transparent === true ? { ...source, transparent: false } : source;
  if (canvas === null || (jpeg && canvas.jpg === undefined)) return null;
  await loadFontsForText(fontUses(painted));
  const painter = new SelectionPainter(canvas.context, painted, size);
  // A canceled export stops at the slice it is in, or before the first.
  while (options.signal?.aborted !== true && !painter.paint()) await options.nextFrame();
  if (options.signal?.aborted === true) return null;
  const blob = jpeg ? await canvas.jpg?.() : await canvas.png();
  return blob === undefined ? null : { blob, size };
}

/**
 * A picture drawn as SVG: its text, and the size it is shown at and the board units it holds.
 */
export interface SvgPicture {
  readonly svg: string;
  /**
   * The size the picture is shown at, in pixels, whole numbers of at most MAX_SVG_SIDE.
   */
  readonly width: number;
  readonly height: number;
  /**
   * The part of the board it shows, in board units.
   */
  readonly area: Rect;
}

/**
 * What an SVG picture is made with.
 */
export interface SvgOptions {
  readonly area?: Rect | null;
  readonly signal?: AbortSignal | null;
  readonly nextFrame: () => Promise<void>;
  /**
   * Measures text as the page does; the page's off-screen canvas when left out.
   */
  readonly measure?: TextMeasure | null;
  /**
   * A picture as an address a document embeds (a `data:` one), or null when it cannot be made;
   * the page's encoder when left out.
   */
  readonly encode?: (image: CanvasImageSource) => Promise<string | null>;
  /**
   * The most characters the document may hold, with the pictures it embeds; MAX_SVG_CHARACTERS
   * when left out. A test gives a small one.
   */
  readonly limit?: number;
}

/**
 * Whether the export was canceled, read fresh each time (a cancel may come during any await).
 */
function canceled(signal: AbortSignal | null | undefined): boolean {
  return signal?.aborted === true;
}

/**
 * The page's text measure: an off-screen canvas's context, or null where there is none.
 */
function pageMeasure(): TextMeasure | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  return new OffscreenCanvas(1, 1).getContext("2d");
}

/**
 * The blocks of `source` drawn as one SVG, painted a slice a frame through the same painter as the
 * PNG: null for no blocks, `too_large` for a picture past what one document holds (16 million
 * characters, with the pictures it embeds).
 * Pictures a block shows are embedded as `data:` images.
 */
export async function selectionSvg(
  source: ImageSource,
  options: SvgOptions,
): Promise<SvgPicture | "too_large" | null> {
  const area = exportArea(source, options.area);
  // The part of the board first, then the recording context, painted a slice a frame.
  if (area === null) return null;
  const size: ImageSize = { width: area.w, height: area.h, scale: 1, area, scaledDown: false };
  const measure = options.measure === undefined ? pageMeasure() : options.measure;
  const context = new SvgContext(measure === null ? {} : { measure });
  await loadFontsForText(fontUses(source));
  const painter = new SelectionPainter(context, source, size);
  const limit = options.limit ?? MAX_SVG_CHARACTERS;
  while (options.signal?.aborted !== true && !painter.paint()) {
    if (context.characters > limit) return "too_large";
    await options.nextFrame();
  }
  if (options.signal?.aborted === true) return null;
  // The last slice may have crossed the limit with nothing after it to notice.
  if (context.characters > limit) return "too_large";
  const encode = options.encode ?? embeddedAddress;
  const addresses: string[] = [];
  let embedded = context.characters;
  for (const image of context.pictures) {
    // A canceled export stops encoding, and a picture that takes the document past 16 MB ends it.
    if (canceled(options.signal)) return null;
    const address = await encode(image) ?? "";
    embedded += address.length;
    if (embedded > limit) return "too_large";
    addresses.push(address);
  }
  const shrink = Math.min(1, MAX_SVG_SIDE / Math.max(area.w, area.h));
  const shown = {
    width: Math.max(1, Math.round(area.w * shrink)),
    height: Math.max(1, Math.round(area.h * shrink)),
  };
  const svg = context.svg(
    area.w,
    area.h,
    shown,
    addresses.map((address) => address === "" ? undefined : address),
  );
  return { svg, ...shown, area };
}

/**
 * A picture as a `data:` PNG address, drawn on an off-screen canvas at its own size (at most
 * MAX_EMBEDDED_SIDE a side); null where the page has no canvas or the picture cannot be drawn.
 */
export async function embeddedAddress(image: CanvasImageSource): Promise<string | null> {
  if (typeof OffscreenCanvas === "undefined") return null;
  const natural = "width" in image && "height" in image
    ? { w: Number(image.width), h: Number(image.height) }
    : { w: 0, h: 0 };
  if (!(natural.w > 0 && natural.h > 0)) return null;
  const shrink = Math.min(1, MAX_EMBEDDED_SIDE / Math.max(natural.w, natural.h));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(natural.w * shrink)),
    Math.max(1, Math.round(natural.h * shrink)),
  );
  const context = canvas.getContext("2d");
  if (context === null) return null;
  // A picture the browser cannot draw (a closed bitmap, a tainted source) is left out.
  return await encodedPng(canvas, context, image).catch((error) =>
    fallbackWhenExpected(error, null, DOMException)
  );
}

/**
 * `image` drawn on `canvas` and written as a `data:` PNG address.
 */
async function encodedPng(
  canvas: OffscreenCanvas,
  context: OffscreenCanvasRenderingContext2D,
  image: CanvasImageSource,
): Promise<string> {
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return `data:image/png;base64,${base64Of(new Uint8Array(await blob.arrayBuffer()))}`;
}

/**
 * Bytes as base64, in chunks so a large picture never overflows the call's arguments.
 */
export function base64Of(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(text);
}
