/**
 * @module
 * An image's crop as the picture sprite draws it (parity_09, ADR-0124): the part of the picture a
 * place shows, read once and held inside the picture, as one rectangle in the picture's pixels, so
 * the preview, the frame and the drawn picture agree; and whether two parts are the same, so the
 * sprite draws again whenever the crop changes.
 */
import type { PicturePlace } from "./blocks/drawing.ts";
import { cropToFit } from "./linkLook.ts";

/**
 * A part of a picture as shares of its width and height: an image's crop (ADR-0124).
 */
export interface PicturePart {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The part of its picture a place shows: an image's crop, or undefined for the whole picture,
 * any other picture, or a crop that names no part of the picture (a share that is no number).
 */
export function partOf(place: PicturePlace): PicturePart | undefined {
  const part = place.bitmap === undefined ? undefined : place.part;
  if (part === undefined) return undefined;
  const usable = [part.x, part.y, part.w, part.h].every(Number.isFinite) && part.w > 0 &&
    part.h > 0;
  return usable ? part : undefined;
}

/**
 * Whether two parts of a picture are the same, either undefined meaning the whole picture.
 */
export function samePart(one: PicturePart | undefined, other: PicturePart | undefined): boolean {
  if (one === undefined || other === undefined) return one === other;
  return one.x === other.x && one.y === other.y && one.w === other.w && one.h === other.h;
}

/**
 * The frame of a `width` by `height` texture a part keeps, in the texture's pixels (parity_09): the
 * part held inside the texture and at least one pixel each way, so the frame the preview showed is
 * the frame drawn, and a part reaching past an edge is cut back to it rather than stretched.
 */
export function keptFrame(
  part: PicturePart,
  width: number,
  height: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const side = (start: number, size: number, whole: number) => {
    const from = Math.min(Math.max(0, start * whole), Math.max(0, whole - 1));
    const to = Math.min(whole, Math.max(from + 1, (start + size) * whole));
    return { from, size: Math.max(1, to - from) };
  };
  const across = side(part.x, part.w, width);
  const down = side(part.y, part.h, height);
  return { x: across.from, y: down.from, w: across.size, h: down.size };
}

/**
 * The frame of a `width` by `height` texture a picture shows in `place`: the part an image's crop
 * keeps, or with none the texture cut to the place's shape, never stretched.
 */
export function shownFrame(
  part: PicturePart | undefined,
  width: number,
  height: number,
  place: { readonly w: number; readonly h: number },
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  return part === undefined
    ? cropToFit(width, height, place.w, place.h)
    : keptFrame(part, width, height);
}

/**
 * Whether two blocks show the same picture: the same file, the same crop and the same look of it.
 */
export function samePicture(
  one: {
    readonly image?: { readonly asset: string; readonly crop?: PicturePart };
    readonly picture?: unknown;
  },
  other: {
    readonly image?: { readonly asset: string; readonly crop?: PicturePart };
    readonly picture?: unknown;
  },
): boolean {
  return one.image?.asset === other.image?.asset && samePart(one.image?.crop, other.image?.crop) &&
    one.picture === other.picture;
}
