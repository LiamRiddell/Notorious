/**
 * @module
 * A picture on a block (#176, ADR-0117), as every kind that shows one reads it: the vault blob with
 * the original file, named by the SHA-256 of its bytes and written once, with its size in pixels
 * and its crop. The image kind is the images plugin's (ADR-0388), and a table's covers and a
 * Mermaid diagram's drawing are pictures too, so what a picture is stays here: where its original
 * goes in an export, the size it is shown at, the part of it a crop shows, its alt text's limit
 * and how a JSON Canvas node carries one. Data and pure functions only.
 */
import { IMAGE_ASSET, type ImageAsset } from "@notorious/protocol";
import { check } from "@notorious/validation";
import type { Size } from "./definition.ts";

/**
 * The folder of an export that holds each picture's original file.
 */
export const IMAGE_FOLDER = "images";

/**
 * The longest side Scale to original size gives a picture, in board units (#78).
 */
export const MAX_ORIGINAL_SIDE = 1_000;

/**
 * The smallest a picture may be shown, in board units.
 */
export const IMAGE_MINIMUM_SIZE: Size = Object.freeze({ w: 16, h: 16 });

/**
 * The most characters a picture's alt text holds.
 */
export const MAX_ALT_TEXT = 1_000;

/**
 * The size a picture is at, in board units: a pixel to a unit, scaled down (never up) so its long
 * side is at most `longest`, and never below the smallest a picture is shown.
 */
export function imageSizeWithin(
  picture: Pick<ImageAsset, "width" | "height">,
  longest: number,
): Size {
  const scale = Math.min(1, longest / Math.max(picture.width, picture.height));
  return {
    w: Math.max(IMAGE_MINIMUM_SIZE.w, Math.round(picture.width * scale)),
    h: Math.max(IMAGE_MINIMUM_SIZE.h, Math.round(picture.height * scale)),
  };
}

/**
 * The size of the part of a picture a block shows, in pixels: the whole picture, or its crop
 * (ADR-0124), at least a pixel each way.
 */
export function croppedSize(
  image: Pick<ImageAsset, "width" | "height" | "crop">,
): { readonly width: number; readonly height: number } {
  const crop = image.crop;
  if (crop === undefined) return { width: image.width, height: image.height };
  return {
    width: Math.max(1, Math.round(image.width * crop.w)),
    height: Math.max(1, Math.round(image.height * crop.h)),
  };
}

/**
 * The path of a picture's original file in an export, from the export's top folder.
 */
export function imageExportPath(image: Pick<ImageAsset, "asset">): string {
  return `${IMAGE_FOLDER}/${image.asset}`;
}

/**
 * Text for a Markdown picture's alt text, on one line, with the characters that would end or break
 * it escaped, so alt text such as `](javascript:x)` stays text.
 */
export function markdownAlt(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(
    /[\\[\]<>*_`!]/g,
    (character) => `\\${character}`,
  );
}

/**
 * The picture a JSON Canvas node carries under `notorious`, checked as an edit checks it, or
 * undefined for none or one that is not a picture's.
 */
export function canvasImage(image: unknown): ImageAsset | undefined {
  const read = check(IMAGE_ASSET, image);
  return read.ok ? read.value : undefined;
}
