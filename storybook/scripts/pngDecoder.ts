/**
 * @module
 * Reads the PNG files the screenshot script writes and compares, without a library: the
 * chunks, the image data inflated with the web's own `DecompressionStream`, and each row's
 * filter undone, into one RGBA byte per channel. It reads what browsers write for screenshots
 * (8 bits per channel, gray or color, with or without alpha, not interlaced) and refuses
 * anything else, or anything malformed, with a `PngError` that says why.
 */
import { FormatError } from "../../packages/validation/errors.ts";

/**
 * An image as rows of RGBA pixels, four bytes each.
 */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

/**
 * A PNG file could not be read.
 */
export class PngError extends FormatError {
  /**
   * Makes the error with what was wrong.
   */
  constructor(message: string) {
    super({ message });
    this.name = "PngError";
  }
}

/**
 * The widest or tallest image read, in pixels: four times a 4K screen's side, and a limit on
 * the memory a hostile file can ask for.
 */
export const MAX_PNG_SIDE = 16_384;

/**
 * The most pixels an image read may have: an 8K screen's 33 million, so a hostile header of
 * 16,384 by 16,384 (a gigabyte of pixels, and as much again inflated) is refused before any
 * memory is taken for it.
 */
export const MAX_PNG_PIXELS = 7_680 * 4_320;

/**
 * The eight bytes every PNG file starts with.
 */
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * Channels per pixel for each color type read: gray, RGB, gray with alpha, RGBA.
 */
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/**
 * The header and the joined image data of a PNG file.
 */
export interface PngParts {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly data: Uint8Array;
}

/**
 * Reads the chunks: the header (checked), and every image data chunk joined in order.
 */
export function pngParts(bytes: Uint8Array): PngParts {
  if (!(bytes instanceof Uint8Array) || bytes.length < 33) {
    throw new PngError("too short");
  }
  if (SIGNATURE.some((value, index) => bytes[index] !== value)) {
    throw new PngError("not a PNG");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const data: Uint8Array[] = [];
  let header: { width: number; height: number; channels: number } | undefined;
  // Each chunk is a length, a four letter type, the data and a checksum.
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const start = offset + 8;
    if (start + length + 4 > bytes.length) {
      throw new PngError(`the ${type} chunk is cut short`);
    }
    const body = bytes.subarray(start, start + length);
    if (type === "IHDR") header = readHeader(body);
    if (type === "IDAT") data.push(body);
    if (type === "IEND") break;
    offset = start + length + 4;
  }
  if (header === undefined) throw new PngError("no header");
  if (data.length === 0) throw new PngError("no image data");
  return { ...header, data: joinBytes(data) };
}

/**
 * Checks the header and answers the size and channels.
 */
function readHeader(
  body: Uint8Array,
): { width: number; height: number; channels: number } {
  if (body.length !== 13) throw new PngError("a header of the wrong length");
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  const [depth, color, compression, filter, interlace] = body.subarray(8, 13);
  // Refuse an empty or oversized picture first, then any format other than plain 8-bit rows.
  if (
    width === 0 || height === 0 || width > MAX_PNG_SIDE ||
    height > MAX_PNG_SIDE ||
    width * height > MAX_PNG_PIXELS
  ) {
    throw new PngError(`a size this reader refuses: ${width} by ${height}`);
  }
  const channels = CHANNELS[color ?? -1];
  if (depth !== 8 || channels === undefined) {
    throw new PngError(
      `a pixel format this reader refuses: ${depth} bits, color type ${color}`,
    );
  }
  if (compression !== 0 || filter !== 0 || interlace !== 0) {
    throw new PngError(
      "compression, filtering or interlacing this reader refuses",
    );
  }
  return { width, height, channels };
}

/**
 * Joins byte arrays into one.
 */
function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/**
 * The same bytes as a view a Blob takes: over their own buffer when it is an ordinary one, so
 * nothing is copied, or as a copy when they sit in shared memory.
 */
export function ownBuffer(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const { buffer } = bytes;
  return buffer instanceof ArrayBuffer
    ? new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
}

/**
 * Inflates zlib data, refusing more than `limit` bytes of output.
 */
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([ownBuffer(data)]).stream().pipeThrough(
    new DecompressionStream("deflate"),
  );
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for await (const part of stream) {
      total += part.length;
      if (total > limit) {
        throw new PngError("more image data than the size says");
      }
      parts.push(part);
    }
  } catch (error) {
    if (error instanceof PngError) throw error;
    throw new PngError("image data that does not inflate");
  }
  return joinBytes(parts);
}

/**
 * The Paeth predictor from the PNG standard: whichever neighbor is nearest their sum's guess.
 */
export function paeth(left: number, above: number, aboveLeft: number): number {
  const guess = left + above - aboveLeft;
  const toLeft = Math.abs(guess - left);
  const toAbove = Math.abs(guess - above);
  const toAboveLeft = Math.abs(guess - aboveLeft);
  if (toLeft <= toAbove && toLeft <= toAboveLeft) return left;
  return toAbove <= toAboveLeft ? above : aboveLeft;
}

/**
 * Undoes one row's filter in place, given the row above it (zeros for the first).
 */
export function unfilterRow(
  kind: number,
  row: Uint8Array,
  above: Uint8Array,
  step: number,
): void {
  for (let i = 0; i < row.length; i++) {
    // A neighbor outside the row (left of the first pixel, or above the first row) is zero.
    const left = i >= step ? row[i - step] ?? 0 : 0;
    const up = above[i] ?? 0;
    const upLeft = i >= step ? above[i - step] ?? 0 : 0;
    const value = row[i] ?? 0;
    if (kind === 1) row[i] = (value + left) & 255;
    else if (kind === 2) row[i] = (value + up) & 255;
    else if (kind === 3) row[i] = (value + ((left + up) >> 1)) & 255;
    else if (kind === 4) row[i] = (value + paeth(left, up, upLeft)) & 255;
    else if (kind !== 0) {
      throw new PngError(`a row filter this reader refuses: ${kind}`);
    }
  }
}

/**
 * Reads a PNG file into RGBA pixels.
 */
export async function decodePng(bytes: Uint8Array): Promise<RgbaImage> {
  const { width, height, channels, data } = pngParts(bytes);
  const stride = width * channels;
  const raw = await inflate(data, (stride + 1) * height);
  if (raw.length !== (stride + 1) * height) {
    throw new PngError("less image data than the size says");
  }
  const pixels = new Uint8Array(width * height * 4);
  let above = new Uint8Array(stride);
  // Each row is a filter byte and the row's bytes; unfiltered, its channels become RGBA.
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const row = raw.slice(start + 1, start + 1 + stride);
    unfilterRow(raw[start] ?? 0, row, above, channels);
    for (let x = 0; x < width; x++) {
      writePixel(pixels, (y * width + x) * 4, row, x * channels, channels);
    }
    above = row;
  }
  return { width, height, pixels };
}

/**
 * Writes one pixel of a row, whatever its channels, as RGBA.
 */
function writePixel(
  pixels: Uint8Array,
  at: number,
  row: Uint8Array,
  from: number,
  channels: number,
): void {
  const gray = channels <= 2;
  pixels[at] = row[from] ?? 0;
  pixels[at + 1] = row[gray ? from : from + 1] ?? 0;
  pixels[at + 2] = row[gray ? from : from + 2] ?? 0;
  pixels[at + 3] = channels === 4
    ? row[from + 3] ?? 255
    : channels === 2
    ? row[from + 1] ?? 255
    : 255;
}
