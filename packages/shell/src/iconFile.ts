/**
 * @module
 * Reads an ICO file's images and picks the one to draw at a size (#1224). It holds no Windows
 * call, so the shell's window check can read an icon file without loading a system library.
 */
import { ArgumentOutOfRangeError, FormatError } from "@notorious/validation/errors";

/**
 * The largest ICO file a window is given: the app's is about 40 KB, so this leaves room for a
 * richer icon and refuses anything that is plainly not one.
 */
export const MAX_ICON_FILE_BYTES = 1_048_576;

/**
 * The most images an ICO file may list, as the build's own tool allows (tools/ico.ts).
 */
export const MAX_ICON_IMAGES = 64;

/**
 * One square image of an icon, held as PNG bytes.
 */
export interface IconImage {
  /**
   * Its width and height in pixels, from 1 to 256, as the PNG's own header gives it.
   */
  readonly size: number;
  readonly png: Uint8Array;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * The square size of a PNG from its header, or null for anything that is not a square PNG of 1
 * to 256 pixels.
 */
function squarePngSize(png: Uint8Array): number | null {
  if (png.length < 24 || PNG_SIGNATURE.some((byte, i) => png[i] !== byte)) return null;
  if (String.fromCharCode(...png.subarray(12, 16)) !== "IHDR") return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width === height && width >= 1 && width <= 256 ? width : null;
}

/**
 * Reads the PNG images an ICO file holds. An entry that is not a square PNG (an old bitmap entry,
 * or one that points outside the file) is passed over. A file smaller than an icon's header or
 * larger than MAX_ICON_FILE_BYTES, or one listing more than MAX_ICON_IMAGES images, is refused
 * with an ArgumentOutOfRangeError; one that is not an icon, or holds no PNG image, with a
 * FormatError.
 */
export function icoImages(bytes: Uint8Array): IconImage[] {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_ICON_FILE_BYTES || bytes.length < 6) {
    throw new ArgumentOutOfRangeError({
      message: `an icon file is 6 bytes to ${MAX_ICON_FILE_BYTES} bytes`,
      part: "shell",
      context: { limit: MAX_ICON_FILE_BYTES },
    });
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4, true);
  // The header is a reserved zero and the type, 1 for an icon; then 16 bytes for each image.
  if (view.getUint16(0, true) !== 0 || view.getUint16(2, true) !== 1) {
    throw new FormatError({ message: "not an icon file", part: "shell" });
  }
  if (count < 1 || count > MAX_ICON_IMAGES || 6 + 16 * count > bytes.length) {
    throw new ArgumentOutOfRangeError({
      message: `an icon file lists 1 to ${MAX_ICON_IMAGES} images`,
      part: "shell",
      context: { limit: MAX_ICON_IMAGES },
    });
  }
  const images: IconImage[] = [];
  for (let i = 0; i < count; i++) {
    const entry = 6 + 16 * i;
    const length = view.getUint32(entry + 8, true);
    const offset = view.getUint32(entry + 12, true);
    if (offset < 6 + 16 * count || offset + length > bytes.length) continue;
    const png = bytes.subarray(offset, offset + length);
    const size = squarePngSize(png);
    if (size !== null && !images.some((image) => image.size === size)) images.push({ size, png });
  }
  if (images.length === 0) {
    throw new FormatError({ message: "an icon file holds no PNG image", part: "shell" });
  }
  return images;
}

/**
 * The image to draw at `size` pixels: the smallest one at least that big, so Windows only ever
 * shrinks it, or the largest when none is. The small icon thus takes the brand's own small cut
 * (win-16 at 100%) rather than a large image shrunk.
 */
export function imageFor(images: readonly IconImage[], size: number): IconImage | null {
  const wanted = Number.isFinite(size) ? Math.min(256, Math.max(1, Math.round(size))) : 32;
  let smallestFitting: IconImage | null = null;
  let largest: IconImage | null = null;
  for (const image of images) {
    if (largest === null || image.size > largest.size) largest = image;
    if (image.size >= wanted && (smallestFitting === null || image.size < smallestFitting.size)) {
      smallestFitting = image;
    }
  }
  return smallestFitting ?? largest;
}
