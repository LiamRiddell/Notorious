/// <reference lib="dom" />
/**
 * @module
 * Copy picture (#1896): an image's original file as a picture on the clipboard, distinct from
 * Copy as image, which paints the block as the board shows it. The clipboard takes PNG, so a PNG
 * goes as its own bytes, unchanged; any other picture is decoded by the webview and drawn once at
 * its own size (at most 8,192 pixels on a side) into a PNG. Nothing is sent anywhere: the bytes
 * come from the vault through the core and go to the system clipboard.
 */
import { NotSupportedError } from "@notorious/validation/errors";
import { imageFormatOf } from "@notorious/protocol";
import { translate } from "./language.ts";

/**
 * The longest side of the PNG a picture is copied as, in pixels: the board's own limit for a
 * picture it paints.
 */
export const MAX_COPIED_SIDE = 8_192;

/**
 * The first eight bytes of every PNG file.
 */
const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Whether `bytes` begin as a PNG file does.
 */
export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

/**
 * The media type of the picture a blob named `asset` holds, from its extension, or
 * `application/octet-stream` for a name that is no picture's.
 */
export function pictureMimeType(asset: string): string {
  const format = imageFormatOf(asset);
  if (format === null) return "application/octet-stream";
  return format === "svg" ? "image/svg+xml" : `image/${format}`;
}

/**
 * The size a picture of `width` by `height` is copied at: its own, scaled down to fit
 * `MAX_COPIED_SIDE` on its long side, never under a pixel.
 */
export function copiedSize(
  width: number,
  height: number,
): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, MAX_COPIED_SIDE / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Makes a PNG from a picture's bytes: the webview decodes them and draws them into a canvas.
 */
export type PngMaker = (
  bytes: Uint8Array,
  mime: string,
  size: { readonly width: number; readonly height: number },
) => Promise<Blob>;

/**
 * The webview's PNG maker: an SVG is decoded through an image element (so nothing in it runs or
 * loads), every other picture by `createImageBitmap`; the canvas is read out as a PNG.
 */
export async function browserPng(
  bytes: Uint8Array,
  mime: string,
  size: { readonly width: number; readonly height: number },
): Promise<Blob> {
  // Step 1: a canvas of the size the picture is copied at.
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new NotSupportedError({
      message: "the page has no canvas to draw a picture",
      part: "page",
    });
  }
  // Step 2: the picture decoded and drawn once, an SVG through an image so nothing in it runs.
  const source = new Blob([bytes.slice().buffer], { type: mime });
  if (mime === "image/svg+xml") {
    const address = URL.createObjectURL(source);
    try {
      const element = new Image();
      element.src = address;
      await element.decode();
      context.drawImage(element, 0, 0, size.width, size.height);
    } finally {
      URL.revokeObjectURL(address);
    }
  } else {
    const bitmap = await createImageBitmap(source);
    try {
      context.drawImage(bitmap, 0, 0, size.width, size.height);
    } finally {
      bitmap.close();
    }
  }
  // Step 3: the canvas read out as a PNG.
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((made) => {
      if (made === null) {
        reject(new NotSupportedError({ message: "the canvas made no PNG", part: "page" }));
      } else resolve(made);
    }, "image/png");
  });
}

/**
 * The PNG for picture `asset`, whose original file is `bytes` and whose size in pixels is `size`:
 * the bytes themselves for a PNG, else `make`'s drawing of them.
 */
export async function pictureAsPng(
  bytes: Uint8Array,
  asset: string,
  size: { readonly width: number; readonly height: number },
  make: PngMaker = browserPng,
): Promise<Blob> {
  if (isPng(bytes)) return new Blob([bytes.slice().buffer], { type: "image/png" });
  return await make(bytes, pictureMimeType(asset), copiedSize(size.width, size.height));
}

/**
 * What the status line says about copying a picture: that it was copied, that it could not be, and
 * that no one image was selected.
 */
export function copyPictureWords(): {
  readonly copied: string;
  readonly failed: string;
  readonly select: string;
} {
  return {
    copied: translate("pic.copied"),
    failed: translate("pic.notCopied"),
    select: translate("pic.selectToCopy"),
  };
}
