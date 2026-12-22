/// <reference lib="dom" />
/**
 * @module
 * Decoding a picture file in the page (#176, ADR-0117). The file's header is read again and must
 * be the format its blob name says; it is then shown from a `blob:` address the page makes, the
 * only kind of address besides `data:` the page's policy lets an image come from. The browser
 * decodes it off the main thread (`HTMLImageElement.decode`) and makes the canvas's copy at most
 * `PICTURE_COPY_SIDE` long (`createImageBitmap`). An SVG is only ever decoded as a picture, so
 * nothing in it runs or loads. The picture's average color, for its tile far out, is the copy
 * drawn into one pixel.
 */
import { PICTURE_COPY_SIDE } from "@notorious/canvas";
import {
  type ImageAsset,
  type ImageFormat,
  imageFormatOf,
  readImageHeader,
} from "@notorious/model/blocks";
import { FormatError } from "@notorious/validation/errors";
import type { DecodedPicture } from "./boardPictures.ts";

/**
 * The media type each format is shown as.
 */
const MEDIA_TYPES: Readonly<Record<ImageFormat, string>> = Object.freeze({
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
});

/**
 * The size the canvas's copy of a picture is made at: its own, scaled down (never up) so its long
 * side is at most PICTURE_COPY_SIDE, at least a pixel each way.
 */
export function copySize(image: Pick<ImageAsset, "width" | "height">): {
  readonly width: number;
  readonly height: number;
} {
  const scale = Math.min(1, PICTURE_COPY_SIDE / Math.max(image.width, image.height));
  return {
    width: Math.max(1, Math.round(image.width * scale)),
    height: Math.max(1, Math.round(image.height * scale)),
  };
}

/**
 * A color's three channels as 0xRRGGBB, each held from 0 to 255 and one that is no number read as
 * 0.
 */
export function colorOf(red: number, green: number, blue: number): number {
  const channel = (value: number) =>
    Number.isFinite(value) ? Math.max(0, Math.min(255, Math.round(value))) : 0;
  return channel(red) * 0x10000 + channel(green) * 0x100 + channel(blue);
}

/**
 * The average color of a picture's copy, or null where there is no canvas to work it out on.
 */
function averageColor(bitmap: ImageBitmap): number | null {
  if (typeof OffscreenCanvas !== "function") return null;
  const context = new OffscreenCanvas(1, 1).getContext("2d");
  if (context === null) return null;
  context.drawImage(bitmap, 0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  return colorOf(red, green, blue);
}

/**
 * Decodes a picture file for `image`: refused when its header is not the format its name says or
 * the browser cannot decode it, else its copy, its address and its average color.
 */
export async function decodePicture(bytes: Uint8Array, image: ImageAsset): Promise<DecodedPicture> {
  const format = imageFormatOf(image.asset);
  const header = readImageHeader(bytes);
  if (format === null || !header.ok || header.format !== format) {
    throw new FormatError({ message: "the file is not the picture its name says", part: "page" });
  }
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: MEDIA_TYPES[format] }));
  try {
    const element = new Image();
    element.decoding = "async";
    element.src = url;
    await element.decode();
    const size = copySize(image);
    const bitmap = await createImageBitmap(element, {
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: "high",
    });
    return { bitmap, url, color: averageColor(bitmap) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * Lets a decoded picture's address and copy go.
 */
export function releasePicture(decoded: DecodedPicture): void {
  URL.revokeObjectURL(decoded.url);
  decoded.bitmap.close();
}
