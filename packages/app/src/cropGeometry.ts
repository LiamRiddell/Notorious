/**
 * @module
 * Crop mode's geometry (#180, ADR-0124): the whole picture's box on the board, a handle dragged
 * across the crop, the crop moved over the picture, the aspect presets, and the crop to keep when
 * crop mode is done. Every crop is in shares of the picture, as `image.crop` stores it, and stays
 * inside the picture, at least one of its pixels and the smallest size the screen shows each way.
 */
import type { Rect } from "@notorious/canvas";
import { clamp } from "@notorious/common";
import { type ImageAsset, type ImageCrop, MIN_CROP_SHARE } from "@notorious/protocol";
import { translate } from "./language.ts";

/**
 * An image in crop mode: its block, and the picture it showed when crop mode opened, so a replace
 * by someone else ends it (ADR-0124).
 */
export interface Cropping {
  readonly block: string;
  readonly asset: string;
}

/**
 * A crop handle: one of the four corners or the four sides, by compass point.
 */
export type CropHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/**
 * Every crop handle, corners then sides, in the order they draw.
 */
export const CROP_HANDLES: readonly CropHandle[] = Object.freeze([
  "nw",
  "ne",
  "se",
  "sw",
  "n",
  "e",
  "s",
  "w",
]);

/**
 * The aspect presets the crop toolbar offers: free, or a width to height ratio. Free is named
 * when the toolbar draws, in the language shown then.
 */
export const CROP_PRESETS = Object.freeze(
  [
    {
      id: "free",
      get label() {
        return translate("crop.free");
      },
      ratio: null,
    },
    // Original keeps the picture's own proportions, so it is the whole picture and holds that
    // ratio while a handle is dragged (#1896); its ratio is the picture's, read by `presetRatio`.
    {
      id: "original",
      get label() {
        return translate("crop.original");
      },
      ratio: null,
    },
    // Circle crops a square of the picture and draws it as a circle (#1896): the crop keeps the
    // `circle` shape, and a handle drag holds the square.
    {
      id: "circle",
      get label() {
        return translate("crop.circle");
      },
      ratio: 1,
    },
    { id: "1:1", label: "1:1", ratio: 1 },
    { id: "3:4", label: "3:4", ratio: 3 / 4 },
    { id: "4:3", label: "4:3", ratio: 4 / 3 },
    { id: "3:2", label: "3:2", ratio: 3 / 2 },
    { id: "16:9", label: "16:9", ratio: 16 / 9 },
  ] as const,
);

/**
 * An aspect preset's id.
 */
export type CropPreset = (typeof CROP_PRESETS)[number]["id"];

/**
 * The whole picture, as a crop.
 */
export const WHOLE_PICTURE: ImageCrop = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

/**
 * The smallest crop on screen each way, in pixels.
 */
export const MIN_CROP_SCREEN = 8;

/**
 * How near a side of a crop may come to the picture's edge and still be read as on it, so a crop
 * dragged back out to the edges is the whole picture again.
 */
const EDGE = 1e-6;

/**
 * An image as crop mode reads it: its box on the board and the picture it shows.
 */
export interface CroppedImage {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly image: ImageAsset;
}

/**
 * The whole picture's box on the board: where the picture would lie shown whole, at the scale the
 * image draws it now, its crop the part the image's box shows.
 */
export function pictureBox(block: CroppedImage): Rect {
  const crop = block.image.crop ?? WHOLE_PICTURE;
  const w = block.w / crop.w;
  const h = block.h / crop.h;
  return { x: block.x - crop.x * w, y: block.y - crop.y * h, w, h };
}

/**
 * The smallest crop each way, in shares: one pixel of the picture, the smallest crop the vault
 * keeps, and `MIN_CROP_SCREEN` pixels of the picture's box on screen (`screen`, its size there).
 */
export function minimumCrop(
  image: ImageAsset,
  screen: { readonly w: number; readonly h: number },
): { readonly w: number; readonly h: number } {
  const each = (pixels: number, shown: number) =>
    Math.min(
      1,
      Math.max(
        MIN_CROP_SHARE,
        1 / pixels,
        shown > 0 && Number.isFinite(shown) ? MIN_CROP_SCREEN / shown : 0,
      ),
    );
  return { w: each(image.width, screen.w), h: each(image.height, screen.h) };
}

/**
 * A crop moved and cut back inside the picture, its sides at least `min`.
 */
function inside(rect: ImageCrop, min: { readonly w: number; readonly h: number }): ImageCrop {
  const w = clamp(rect.w, min.w, 1);
  const h = clamp(rect.h, min.h, 1);
  return { x: within(rect.x, w), y: within(rect.y, h), w, h };
}

/**
 * Where a side of `size` starts so it ends inside the picture: as it is when it already does,
 * to within rounding, else moved in.
 */
function within(start: number, size: number): number {
  if (start < 0) return 0;
  return start + size > 1 + 1e-12 ? 1 - size : start;
}

/**
 * The crop's height to width in shares for a picture ratio (width over height in pixels).
 */
export function shareRatio(ratio: number, image: ImageAsset): number {
  return image.width / (ratio * image.height);
}

/**
 * A crop with one handle dragged by `delta` (in shares of the picture): free, or keeping `ratio`,
 * a height to width in shares (Shift on a corner keeps the crop's own; a preset its own). The
 * opposite corner or side stays put, and the crop never leaves the picture or gets smaller than
 * `min`.
 */
export function dragHandle(
  rect: ImageCrop,
  handle: CropHandle,
  delta: { readonly x: number; readonly y: number },
  min: { readonly w: number; readonly h: number },
  ratio: number | null,
): ImageCrop {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) return rect;
  if (ratio !== null && Number.isFinite(ratio) && ratio > 0) {
    return handle.length === 2
      ? cornerKeepingRatio(rect, handle, delta, min, ratio)
      : sideKeepingRatio(rect, handle, delta, min, ratio);
  }
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.w;
  let bottom = rect.y + rect.h;
  // Each side the handle carries moves, never past the picture's edge or nearer than `min` to
  // the side opposite.
  if (handle.includes("w")) left = clamp(left + delta.x, 0, right - min.w);
  if (handle.includes("e")) right = clamp(right + delta.x, left + min.w, 1);
  if (handle.includes("n")) top = clamp(top + delta.y, 0, bottom - min.h);
  if (handle.includes("s")) bottom = clamp(bottom + delta.y, top + min.h, 1);
  return inside({ x: left, y: top, w: right - left, h: bottom - top }, min);
}

/**
 * A corner dragged keeping `ratio`: the opposite corner stays, and the crop grows to the larger
 * of the two ways the pointer went, cut back to the picture.
 */
function cornerKeepingRatio(
  rect: ImageCrop,
  handle: CropHandle,
  delta: { readonly x: number; readonly y: number },
  min: { readonly w: number; readonly h: number },
  ratio: number,
): ImageCrop {
  const east = handle.includes("e");
  const south = handle.includes("s");
  const anchorX = east ? rect.x : rect.x + rect.w;
  const anchorY = south ? rect.y : rect.y + rect.h;
  const wanted = Math.max(
    Math.abs((east ? rect.x + rect.w + delta.x : rect.x + delta.x) - anchorX),
    Math.abs((south ? rect.y + rect.h + delta.y : rect.y + delta.y) - anchorY) / ratio,
  );
  const most = Math.min(east ? 1 - anchorX : anchorX, (south ? 1 - anchorY : anchorY) / ratio);
  const w = Math.max(Math.min(wanted, most), min.w, min.h / ratio);
  const h = w * ratio;
  return inside({ x: east ? anchorX : anchorX - w, y: south ? anchorY : anchorY - h, w, h }, min);
}

/**
 * A side dragged keeping `ratio`: the opposite side stays, and the crop grows the other way about
 * its middle, cut back to the picture.
 */
function sideKeepingRatio(
  rect: ImageCrop,
  handle: CropHandle,
  delta: { readonly x: number; readonly y: number },
  min: { readonly w: number; readonly h: number },
  ratio: number,
): ImageCrop {
  if (handle === "e" || handle === "w") {
    const middle = rect.y + rect.h / 2;
    const anchor = handle === "e" ? rect.x : rect.x + rect.w;
    const wanted = handle === "e" ? rect.w + delta.x : rect.w - delta.x;
    const most = Math.min(
      handle === "e" ? 1 - anchor : anchor,
      2 * Math.min(middle, 1 - middle) / ratio,
    );
    const w = Math.max(Math.min(wanted, most), min.w, min.h / ratio);
    const h = w * ratio;
    return inside({ x: handle === "e" ? anchor : anchor - w, y: middle - h / 2, w, h }, min);
  }
  const middle = rect.x + rect.w / 2;
  const anchor = handle === "s" ? rect.y : rect.y + rect.h;
  const wanted = handle === "s" ? rect.h + delta.y : rect.h - delta.y;
  const most = Math.min(
    handle === "s" ? 1 - anchor : anchor,
    2 * Math.min(middle, 1 - middle) * ratio,
  );
  const h = Math.max(Math.min(wanted, most), min.h, min.w * ratio);
  const w = h / ratio;
  return inside({ x: middle - w / 2, y: handle === "s" ? anchor : anchor - h, w, h }, min);
}

/**
 * A crop moved over the still picture by `delta`, in shares, held inside it.
 */
export function moveCrop(
  rect: ImageCrop,
  delta: { readonly x: number; readonly y: number },
): ImageCrop {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) return rect;
  return {
    ...rect,
    x: clamp(rect.x + delta.x, 0, 1 - rect.w),
    y: clamp(rect.y + delta.y, 0, 1 - rect.h),
  };
}

/**
 * A preset's width to height ratio for a picture, or null for Free: a fixed ratio as listed, and
 * for Original the picture's own (#1896).
 */
export function presetRatio(preset: CropPreset, image: ImageAsset): number | null {
  if (preset === "original") return image.width / image.height;
  return CROP_PRESETS.find((each) => each.id === preset)?.ratio ?? null;
}

/**
 * The largest crop of a preset's ratio, centered on the picture; the whole picture for Free and
 * Original.
 */
export function presetCrop(preset: CropPreset, image: ImageAsset): ImageCrop {
  const ratio = presetRatio(preset, image);
  if (ratio === null) return WHOLE_PICTURE;
  const k = shareRatio(ratio, image);
  const w = k <= 1 ? 1 : 1 / k;
  const h = w * k;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/**
 * `rect` with the outline `preset` gives it: the circle for Circle, the rectangle for every other
 * preset, so a crop dragged after a preset keeps its shape until another preset is chosen (#1896).
 */
export function shapedCrop(rect: ImageCrop, preset: CropPreset): ImageCrop {
  const { shape: _shape, ...plain } = rect;
  return preset === "circle" ? { ...plain, shape: "circle" } : plain;
}

/**
 * The preset an image's crop reads as when crop mode opens: Circle for a circle, else Free.
 */
export function presetOf(crop: ImageCrop | undefined): CropPreset {
  return crop?.shape === "circle" ? "circle" : "free";
}

/**
 * The crop to keep: null when it shows the whole picture, so an image dragged back out to its
 * edges keeps no crop.
 */
export function keptCrop(rect: ImageCrop): ImageCrop | null {
  // A circle is a crop even where it takes the whole picture (a square picture, #1896).
  if (rect.shape !== undefined) return rect;
  const whole = rect.x <= EDGE && rect.y <= EDGE && rect.x + rect.w >= 1 - EDGE &&
    rect.y + rect.h >= 1 - EDGE;
  return whole ? null : rect;
}

/**
 * Whether two crops are the same, either none meaning the whole picture.
 */
export function sameCrop(
  one: ImageCrop | null | undefined,
  other: ImageCrop | null | undefined,
): boolean {
  const first = one ?? WHOLE_PICTURE;
  const second = other ?? WHOLE_PICTURE;
  return first.shape === second.shape && Math.abs(first.x - second.x) <= EDGE &&
    Math.abs(first.y - second.y) <= EDGE && Math.abs(first.w - second.w) <= EDGE &&
    Math.abs(first.h - second.h) <= EDGE;
}

/**
 * The edit crop mode ends with: `board.image.crop` keeping `rect` (none for the whole picture),
 * or null when it is the crop the image has, so a crop left as it was is no change.
 */
export function cropEdit(
  id: string,
  rect: ImageCrop,
  current: ImageCrop | undefined,
):
  | { readonly command: "board.image.crop"; readonly input: { id: string; rect: ImageCrop | null } }
  | null {
  return sameCrop(rect, current)
    ? null
    : { command: "board.image.crop", input: { id, rect: keptCrop(rect) } };
}
