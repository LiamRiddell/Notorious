/**
 * @module
 * A PDF of pictures, one a page (#236, ADR-0206): the PNGs the window paints, each frame's on a
 * page of its own, put into a PDF without a library. A PNG's pixels are its IDAT data inflated and
 * unfiltered; the PDF holds the color as one Flate image and the alpha, when any pixel is not
 * opaque, as its soft mask, so the page shows exactly the picture. Each page is the picture's size
 * on the board, three quarters of a point a board unit, as a CSS pixel is printed.
 *
 * Pixels are read a row at a time through the browser's own streams (DecompressionStream and
 * CompressionStream, which Deno has), so a page of 8,192 by 8,192 pixels never holds more than a
 * few rows unpacked.
 *
 * ```mermaid
 * flowchart LR
 *   PNG["PNG bytes"] --> CHUNKS["IHDR, IDAT"] --> INFLATE["Inflate"] --> ROWS["Unfilter a row at a time"]
 *   ROWS --> RGB["Color, deflated"] & ALPHA["Alpha, deflated (none when opaque)"]
 *   RGB & ALPHA --> PAGE["Page: image XObject and soft mask"] --> PDF["Objects, xref, trailer"]
 * ```
 */
import { FormatError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { logFailure } from "./failureLog.ts";

/**
 * The most pages one PDF holds.
 */
export const MAX_PDF_PAGES = 500;

/**
 * The longest side a page's picture may have, in pixels: the painter's own limit.
 */
export const MAX_PAGE_SIDE = 8_192;

/**
 * Why a picture could not go into a PDF: a FormatError (`core.pdf-picture`), since each is a PNG
 * or a set of pages that does not read as one the PDF can hold.
 */
export class PdfPictureError extends FormatError {
  constructor(message: string, cause?: unknown) {
    super({ code: "core.pdf-picture", message, ...(cause === undefined ? {} : { cause }) });
    this.name = "PdfPictureError";
  }
}

/**
 * A part of a page, in board units.
 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * One tile of a page too large for one picture (#236): its PNG and where it goes, in board units
 * from the page's top left corner.
 */
export interface PdfTile extends Rect {
  readonly png: Uint8Array;
}

/**
 * One page: a PNG and the scale it was painted at, pixels a board unit; or tiles side by side on
 * a page `width` by `height` board units.
 */
export type PdfPage =
  | { readonly png: Uint8Array; readonly scale: number }
  | { readonly tiles: readonly PdfTile[]; readonly width: number; readonly height: number };

/**
 * A picture ready for a page: its size, its color deflated and its alpha deflated, or null when
 * every pixel is opaque.
 */
interface PageImage {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array<ArrayBuffer>;
  readonly alpha: Uint8Array<ArrayBuffer> | null;
}

/**
 * The PNG signature.
 */
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * A PNG's header: its size and how its pixels are stored.
 */
interface PngHeader {
  readonly width: number;
  readonly height: number;
  readonly channels: 3 | 4;
}

/**
 * The header and the joined IDAT data of `png`, or a PdfPictureError for anything but an
 * 8-bit, non-interlaced RGB or RGBA PNG, which is what a canvas encodes.
 */
export function readPng(png: Uint8Array): { header: PngHeader; data: Uint8Array<ArrayBuffer> } {
  if (png.length < 33 || SIGNATURE.some((byte, at) => png[at] !== byte)) {
    throw new PdfPictureError("not a PNG");
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let header: PngHeader | null = null;
  const parts: Uint8Array[] = [];
  for (let at = 8; at + 12 <= png.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const start = at + 8;
    if (length > png.length - start - 4) throw new PdfPictureError("a PNG chunk runs past the end");
    if (type === "IHDR") header = readHeader(view, start);
    else if (type === "IDAT") parts.push(png.subarray(start, start + length));
    else if (type === "IEND") break;
    at = start + length + 4;
  }
  if (header === null || parts.length === 0) throw new PdfPictureError("a PNG with no pixels");
  return { header, data: joined(parts) };
}

/**
 * The IHDR chunk at `at`, checked: a size within MAX_PAGE_SIDE, 8 bits, RGB or RGBA, no interlace.
 */
function readHeader(view: DataView, at: number): PngHeader {
  const width = view.getUint32(at);
  const height = view.getUint32(at + 4);
  const depth = view.getUint8(at + 8);
  const color = view.getUint8(at + 9);
  const interlace = view.getUint8(at + 12);
  if (width < 1 || height < 1 || width > MAX_PAGE_SIDE || height > MAX_PAGE_SIDE) {
    throw new PdfPictureError(`a picture of ${width} by ${height} pixels is past ${MAX_PAGE_SIDE}`);
  }
  if (depth !== 8 || (color !== 2 && color !== 6) || interlace !== 0) {
    throw new PdfPictureError("only 8-bit RGB or RGBA pictures, not interlaced, go into a PDF");
  }
  return { width, height, channels: color === 6 ? 4 : 3 };
}

/**
 * `parts` as one array.
 */
function joined(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/**
 * The Paeth predictor of PNG's filter 4.
 */
function paeth(left: number, up: number, corner: number): number {
  const guess = left + up - corner;
  const toLeft = Math.abs(guess - left);
  const toUp = Math.abs(guess - up);
  const toCorner = Math.abs(guess - corner);
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

/**
 * Undoes `filter` on `row` in place, `previous` being the row above unfiltered (zeros for the
 * first) and `bpp` the bytes of one pixel. A filter PNG does not define is refused.
 */
export function unfilter(
  filter: number,
  row: Uint8Array,
  previous: Uint8Array,
  bpp: number,
): void {
  // Each byte is predicted from the pixel to its left, the one above and the one above-left,
  // all as unfiltered already.
  for (let at = 0; at < row.length; at++) {
    const left = at >= bpp ? row[at - bpp] ?? 0 : 0;
    const up = previous[at] ?? 0;
    const corner = at >= bpp ? previous[at - bpp] ?? 0 : 0;
    const value = row[at] ?? 0;
    switch (filter) {
      case 0:
        break;
      case 1:
        row[at] = (value + left) & 0xff;
        break;
      case 2:
        row[at] = (value + up) & 0xff;
        break;
      case 3:
        row[at] = (value + ((left + up) >> 1)) & 0xff;
        break;
      case 4:
        row[at] = (value + paeth(left, up, corner)) & 0xff;
        break;
      default:
        throw new PdfPictureError(`a PNG row with filter ${filter}`);
    }
  }
}

/**
 * A deflating stream and the bytes it makes, read as they come so its writer never waits.
 */
function deflater(): {
  writer: WritableStreamDefaultWriter<BufferSource>;
  done: Promise<Uint8Array<ArrayBuffer>>;
} {
  const stream = new CompressionStream("deflate");
  const done = new Response(stream.readable).arrayBuffer().then((buffer) => new Uint8Array(buffer));
  return { writer: stream.writable.getWriter(), done };
}

/**
 * The picture of `png` ready for a page: its rows inflated and unfiltered one at a time, the
 * color and the alpha each deflated again. Refused with a PdfPictureError for a PNG that is not
 * whole.
 */
export async function pageImage(png: Uint8Array): Promise<PageImage> {
  const { header, data } = readPng(png);
  const { width, height, channels } = header;
  const stride = width * channels;
  const inflate = new DecompressionStream("deflate");
  const writer = inflate.writable.getWriter();
  // Data that does not inflate fails the reader below too, which refuses the PNG; anything
  // else that stops the write is logged.
  void writer.write(data).then(() => writer.close())
    .catch((error) => loggedFallback(error, undefined, "core", TypeError));
  const rgb = deflater();
  const alpha = deflater();
  let opaque = true;
  let previous = new Uint8Array(stride);
  let pending: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  let rows = 0;
  const reader = inflate.readable.getReader();
  try {
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      pending = joined([pending, read.value]);
      let at = 0;
      // Each whole row in what has arrived: its filter byte, then its pixels.
      while (pending.length - at >= stride + 1 && rows < height) {
        const row = pending.slice(at + 1, at + 1 + stride);
        unfilter(pending[at] ?? 0, row, previous, channels);
        const split = splitRow(row, width, channels);
        if (split.alpha.some((value) => value !== 255)) opaque = false;
        await rgb.writer.write(split.rgb);
        await alpha.writer.write(split.alpha);
        previous = row;
        rows++;
        at += stride + 1;
      }
      pending = pending.slice(at);
    }
  } catch (error) {
    throw error instanceof PdfPictureError
      ? error
      : new PdfPictureError("a PNG that is not whole", error);
  } finally {
    await Promise.all([rgb.writer.close(), alpha.writer.close()])
      .catch((error) => logFailure(error));
  }
  if (rows !== height) throw new PdfPictureError("a PNG with rows missing");
  const [color, mask] = await Promise.all([rgb.done, alpha.done]);
  return { width, height, rgb: color, alpha: opaque ? null : mask };
}

/**
 * One row's color and alpha, apart; an RGB row is wholly opaque.
 */
function splitRow(
  row: Uint8Array,
  width: number,
  channels: 3 | 4,
): { rgb: Uint8Array<ArrayBuffer>; alpha: Uint8Array<ArrayBuffer> } {
  if (channels === 3) return { rgb: row.slice(), alpha: new Uint8Array(width).fill(255) };
  const rgb = new Uint8Array(width * 3);
  const alpha = new Uint8Array(width);
  for (let pixel = 0; pixel < width; pixel++) {
    rgb[pixel * 3] = row[pixel * 4] ?? 0;
    rgb[pixel * 3 + 1] = row[pixel * 4 + 1] ?? 0;
    rgb[pixel * 3 + 2] = row[pixel * 4 + 2] ?? 0;
    alpha[pixel] = row[pixel * 4 + 3] ?? 0;
  }
  return { rgb, alpha };
}

/**
 * `text` as a PDF text string: UTF-16 with its byte-order mark, in hex, so no character of a
 * board's name can end the string or reach the file's syntax.
 */
export function pdfText(text: string): string {
  let hex = "FEFF";
  for (let at = 0; at < text.length; at++) {
    hex += text.charCodeAt(at).toString(16).toUpperCase().padStart(4, "0");
  }
  return `<${hex}>`;
}

/**
 * A number for a PDF: at most two decimals, never an exponent.
 */
function pdfNumber(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2).replace(/\.?0+$/, "");
}

/**
 * The bytes of a PDF being written, with the offset of each object for the cross-reference table.
 */
class PdfWriter {
  readonly #parts: Uint8Array[] = [];
  readonly #offsets: number[] = [];
  #length = 0;

  /**
   * Adds text, as Latin-1, which every PDF keyword and number is.
   */
  text(value: string): void {
    this.bytes(Uint8Array.from(value, (character) => character.charCodeAt(0) & 0xff));
  }

  bytes(value: Uint8Array): void {
    this.#parts.push(value);
    this.#length += value.length;
  }

  /**
   * Starts object `id`, noting where it is.
   */
  object(id: number, body: string, stream?: Uint8Array): void {
    this.#offsets[id] = this.#length;
    if (stream === undefined) {
      this.text(`${id} 0 obj\n${body}\nendobj\n`);
      return;
    }
    this.text(`${id} 0 obj\n${body.replace(/>>$/, ` /Length ${stream.length} >>`)}\nstream\n`);
    this.bytes(stream);
    this.text("\nendstream\nendobj\n");
  }

  /**
   * Ends the file: the cross-reference table and the trailer naming the catalog and the info.
   */
  finish(count: number, details: number): Uint8Array {
    const start = this.#length;
    let table = `xref\n0 ${count + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= count; id++) {
      table += `${String(this.#offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`;
    }
    this.text(table);
    this.text(`trailer\n<< /Size ${count + 1} /Root 1 0 R /Info ${details} 0 R >>\n`);
    this.text(`startxref\n${start}\n%%EOF\n`);
    return joined(this.#parts);
  }
}

/**
 * The most points a page's side may be: 200 inches, the largest page PDF readers open. A larger
 * page is drawn smaller, the same shape.
 */
export const MAX_PAGE_POINTS = 14_400;

/**
 * Points a board unit, as a CSS pixel is printed.
 */
const POINTS_A_UNIT = 0.75;

/**
 * Where each picture of a page goes, in board units from the page's top left corner, and the
 * page's size; one picture covering the whole page for a page painted in one piece.
 */
function layoutOf(
  page: PdfPage,
  images: readonly PageImage[],
): { width: number; height: number; tiles: readonly Rect[] } {
  if ("png" in page) {
    const scale = Number.isFinite(page.scale) && page.scale > 0 ? page.scale : 1;
    const image = images[0];
    const width = (image?.width ?? 1) / scale;
    const height = (image?.height ?? 1) / scale;
    return { width, height, tiles: [{ x: 0, y: 0, w: width, h: height }] };
  }
  return { width: page.width, height: page.height, tiles: page.tiles };
}

/**
 * A PDF of `pages` in the order given, titled `title`: each page one picture, or tiles placed side
 * by side (#236). Refused with a PdfPictureError for no pages, more than MAX_PDF_PAGES, or a
 * picture that is not a whole 8-bit PNG.
 */
export async function pdfOfPictures(pages: readonly PdfPage[], title: string): Promise<Uint8Array> {
  if (pages.length === 0) throw new PdfPictureError("no pages");
  if (pages.length > MAX_PDF_PAGES) {
    throw new PdfPictureError(`at most ${MAX_PDF_PAGES} pages go into one PDF`);
  }
  const pdf = new PdfWriter();
  pdf.text("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  // Objects 1 to 3 are the catalog, the page tree and the details; the rest are numbered as they
  // are written, and the page tree, which lists the pages, is written last.
  let next = 4;
  const kids: number[] = [];
  pdf.object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  pdf.object(3, `<< /Title ${pdfText(title)} /Producer ${pdfText("Notorious")} >>`);
  for (const page of pages) {
    const pngs = "png" in page ? [page.png] : page.tiles.map((tile) => tile.png);
    const images = [];
    for (const png of pngs) images.push(await pageImage(png));
    const layout = layoutOf(page, images);
    const points = Math.min(
      POINTS_A_UNIT,
      MAX_PAGE_POINTS / Math.max(layout.width, layout.height, 1),
    );
    const pageId = next++;
    const contentsId = next++;
    kids.push(pageId);
    const names: string[] = [];
    let draw = "";
    for (const [index, image] of images.entries()) {
      const tile = layout.tiles[index] ?? { x: 0, y: 0, w: layout.width, h: layout.height };
      const imageId = next++;
      const maskId = image.alpha === null ? null : next++;
      names.push(`/Im${index} ${imageId} 0 R`);
      // PDF counts up from the page's foot; a tile's place is counted down from its head.
      const x = tile.x * points;
      const y = (layout.height - tile.y - tile.h) * points;
      draw += `q ${pdfNumber(tile.w * points)} 0 0 ${pdfNumber(tile.h * points)} ` +
        `${pdfNumber(x)} ${pdfNumber(y)} cm /Im${index} Do Q\n`;
      writeImage(pdf, imageId, maskId, image);
    }
    const size = `${pdfNumber(layout.width * points)} ${pdfNumber(layout.height * points)}`;
    pdf.object(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size}] /Contents ${contentsId} 0 R ` +
        `/Resources << /XObject << ${names.join(" ")} >> >> >>`,
    );
    pdf.object(
      contentsId,
      "<< >>",
      Uint8Array.from(draw, (character) => character.charCodeAt(0)),
    );
  }
  const list = kids.map((id) => `${id} 0 R`).join(" ");
  pdf.object(2, `<< /Type /Pages /Kids [${list}] /Count ${pages.length} >>`);
  return pdf.finish(next - 1, 3);
}

/**
 * Writes one picture as image `imageId` and, when it is not wholly opaque, its alpha as soft mask
 * `maskId`.
 */
function writeImage(pdf: PdfWriter, imageId: number, maskId: number | null, image: PageImage) {
  const mask = maskId === null ? "" : ` /SMask ${maskId} 0 R`;
  pdf.object(
    imageId,
    `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${mask} >>`,
    image.rgb,
  );
  if (maskId === null || image.alpha === null) return;
  pdf.object(
    maskId,
    `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ` +
      "/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode >>",
    image.alpha,
  );
}
