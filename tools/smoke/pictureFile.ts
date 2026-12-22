/**
 * @module
 * Reads the PNG files the everyday run's picture exports write, and the window's own screenshot,
 * the way the run checks them (#1414): whole, or refused with the reason. Every chunk's CRC must
 * hold, the header must come first and the end chunk last with nothing after it, and the image
 * data must inflate to exactly the rows the header names. A file cut short by a full disk, or
 * written over halfway, fails one of these. The rows are inflated and unfiltered one at a time,
 * through the web's own `DecompressionStream` and the Storybook reader's row filters, and only
 * every `step`th pixel across and down is kept, so an 8,192 pixel picture is checked whole without
 * holding all of it.
 *
 * ```mermaid
 * flowchart LR
 *   File[PNG bytes] --> Chunks[chunks: CRC, IHDR first, IEND last]
 *   Chunks --> Inflate[IDAT inflated as a stream]
 *   Inflate --> Rows[each row unfiltered]
 *   Rows --> Kept[every step-th pixel kept]
 *   Kept --> Picture[Picture: size, step, kept RGBA]
 * ```
 */
import { ignoreExpected } from "@notorious/validation/errors";
import { PngError, unfilterRow } from "../../storybook/scripts/pngDecoder.ts";
import { crc32 } from "../zipArchive.ts";

/**
 * The widest or tallest picture read: twice the 8,192 pixels an export allows, so a picture past
 * the limit is read and reported rather than refused as unreadable.
 */
export const MAX_READ_SIDE = 16_384;

/**
 * The most pixels kept across or down; a larger picture keeps every `step`th pixel.
 */
export const KEPT_SIDE = 2_048;

/**
 * The eight bytes every PNG file starts with.
 */
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * Channels per pixel for the color types read: gray, RGB, gray with alpha, RGBA.
 */
const CHANNELS: Readonly<Record<number, number>> = Object.freeze({ 0: 1, 2: 3, 4: 2, 6: 4 });

/**
 * A picture as the run reads it: its size, and every `step`th pixel across and down as RGBA.
 */
export interface Picture {
  /**
   * The picture's width, in its own pixels.
   */
  readonly width: number;
  /**
   * The picture's height, in its own pixels.
   */
  readonly height: number;
  /**
   * How many of the picture's pixels apart the kept pixels are, across and down.
   */
  readonly step: number;
  /**
   * How many pixels are kept across.
   */
  readonly keptWidth: number;
  /**
   * How many pixels are kept down.
   */
  readonly keptHeight: number;
  /**
   * The kept pixels, four bytes each, a row at a time.
   */
  readonly pixels: Uint8Array;
}

/**
 * A PNG's header, read and checked.
 */
interface Header {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
}

/**
 * Checks the header chunk and answers the size and channels.
 */
function readHeader(body: Uint8Array): Header {
  if (body.length !== 13) throw new PngError("a header of the wrong length");
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  const [depth, color, compression, filter, interlace] = body.subarray(8, 13);
  if (width === 0 || height === 0 || width > MAX_READ_SIDE || height > MAX_READ_SIDE) {
    throw new PngError(`a size this reader refuses: ${width} by ${height}`);
  }
  const channels = CHANNELS[color ?? -1];
  if (depth !== 8 || channels === undefined) {
    throw new PngError(`a pixel format this reader refuses: ${depth} bits, color type ${color}`);
  }
  if (compression !== 0 || filter !== 0 || interlace !== 0) {
    throw new PngError("compression, filtering or interlacing this reader refuses");
  }
  return { width, height, channels };
}

/**
 * The header and the image data chunks of a whole PNG file. Throws a `PngError` for a file that
 * is not one, a chunk whose CRC does not hold or that runs past the end, a header that is not
 * first, no image data, and no end chunk or bytes after it.
 */
export function pngChunks(bytes: Uint8Array): { header: Header; data: Uint8Array[] } {
  if (!(bytes instanceof Uint8Array) || bytes.length < 45) throw new PngError("too short");
  if (SIGNATURE.some((value, index) => bytes[index] !== value)) throw new PngError("not a PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const data: Uint8Array[] = [];
  let header: Header | null = null;
  // Each chunk is a length, a four letter type, its data and the CRC of the type and data.
  for (let offset = 8; offset < bytes.length;) {
    if (offset + 12 > bytes.length) throw new PngError("a chunk is cut short");
    const length = view.getUint32(offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length) throw new PngError("a chunk is cut short");
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (crc32(bytes.subarray(offset + 4, end)) !== view.getUint32(end)) {
      throw new PngError(`the ${type} chunk's CRC does not hold`);
    }
    if ((header === null) !== (type === "IHDR")) throw new PngError("the header is not first");
    if (type === "IHDR") header = readHeader(bytes.subarray(offset + 8, end));
    if (type === "IDAT") data.push(bytes.subarray(offset + 8, end));
    if (type === "IEND") {
      if (end + 4 !== bytes.length) throw new PngError("bytes after the end chunk");
      if (header === null || data.length === 0) throw new PngError("no image data");
      return { header, data };
    }
    offset = end + 4;
  }
  throw new PngError("no end chunk");
}

/**
 * Writes one pixel of a row, whatever its channels, as RGBA.
 */
function keepPixel(
  pixels: Uint8Array,
  at: number,
  row: Uint8Array,
  from: number,
  channels: number,
) {
  const gray = channels <= 2;
  pixels[at] = row[from] ?? 0;
  pixels[at + 1] = row[gray ? from : from + 1] ?? 0;
  pixels[at + 2] = row[gray ? from : from + 2] ?? 0;
  pixels[at + 3] = channels === 4 ? row[from + 3] ?? 0 : channels === 2 ? row[from + 1] ?? 0 : 255;
}

/**
 * Feeds the image data chunks into `writer` and closes it. Data that does not inflate fails the
 * reader too, which reports it; the writer's own failure is that same TypeError.
 */
function feed(writer: WritableStreamDefaultWriter<BufferSource>, data: readonly Uint8Array[]) {
  const writes = (async () => {
    for (const part of data) await writer.write(part.slice());
    await writer.close();
  })();
  void writes.catch((error) => ignoreExpected(error, TypeError));
}

/**
 * Reads a PNG file whole, keeping every `step`th pixel so no more than `keptSide` are kept across
 * or down. Throws a `PngError` saying why a file is not whole: see `pngChunks`, and image data
 * that does not inflate, inflates to more or fewer rows than the header names, or uses a row
 * filter PNG does not have.
 */
export async function readPicture(
  bytes: Uint8Array,
  keptSide: number = KEPT_SIDE,
): Promise<Picture> {
  const { header, data } = pngChunks(bytes);
  const { width, height, channels } = header;
  const side = Number.isFinite(keptSide) && keptSide >= 1 ? Math.floor(keptSide) : KEPT_SIDE;
  const step = Math.max(1, Math.ceil(Math.max(width, height) / side));
  const keptWidth = Math.ceil(width / step);
  const keptHeight = Math.ceil(height / step);
  const pixels = new Uint8Array(keptWidth * keptHeight * 4);
  const stride = width * channels;
  const inflate = new DecompressionStream("deflate");
  feed(inflate.writable.getWriter(), data);
  let above = new Uint8Array(stride);
  let pending = new Uint8Array(0);
  let rows = 0;
  try {
    for await (const piece of inflate.readable) {
      const joined = new Uint8Array(pending.length + piece.length);
      joined.set(pending);
      joined.set(piece, pending.length);
      let at = 0;
      // Each whole row that has arrived: its filter byte, then its bytes.
      for (; joined.length - at >= stride + 1; at += stride + 1) {
        if (rows >= height) throw new PngError("more image data than the header says");
        const row = joined.slice(at + 1, at + 1 + stride);
        unfilterRow(joined[at] ?? 0, row, above, channels);
        if (rows % step === 0) keepRow(pixels, row, (rows / step) * keptWidth, step, channels);
        above = row;
        rows += 1;
      }
      pending = joined.slice(at);
    }
  } catch (error) {
    if (error instanceof PngError) throw error;
    throw new PngError("image data that does not inflate");
  }
  if (rows !== height || pending.length !== 0) {
    throw new PngError(`image data for ${rows} rows, not the ${height} the header says`);
  }
  return { width, height, step, keptWidth, keptHeight, pixels };
}

/**
 * Keeps every `step`th pixel of an unfiltered row, from kept pixel `first` on.
 */
function keepRow(
  pixels: Uint8Array,
  row: Uint8Array,
  first: number,
  step: number,
  channels: number,
) {
  const across = Math.ceil(row.length / channels / step);
  for (let i = 0; i < across; i++) {
    keepPixel(pixels, (first + i) * 4, row, i * step * channels, channels);
  }
}

/**
 * The kept pixel nearest the picture's pixel (`x`, `y`), as red, green, blue and alpha, or null
 * outside the picture.
 */
export function pixelAt(
  picture: Picture,
  x: number,
  y: number,
): readonly [number, number, number, number] | null {
  if (!(x >= 0 && y >= 0 && x < picture.width && y < picture.height)) return null;
  const column = Math.min(picture.keptWidth - 1, Math.floor(x / picture.step));
  const line = Math.min(picture.keptHeight - 1, Math.floor(y / picture.step));
  const at = (line * picture.keptWidth + column) * 4;
  const { pixels } = picture;
  return [pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0, pixels[at + 3] ?? 0];
}
