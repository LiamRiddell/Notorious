/**
 * @module
 * Crop mode by keyboard (#1826): the arrow keys move the crop over the still picture by 1 board
 * unit, 10 with Shift, and Ctrl (Cmd) with an arrow resizes it by the same step: Right and Down
 * grow the crop's right and bottom sides, Left and Up bring them in, the crop's left and top
 * staying put. A preset keeps its ratio as it does under the pointer, and the crop never leaves
 * the picture or gets smaller than the least the pointer allows. Enter keeps and Escape leaves, as
 * `cropKey` says. Pure: the crop mode applies what these return.
 */
import type { ImageCrop } from "@notorious/protocol";
import { dragHandle, moveCrop } from "./cropGeometry.ts";

/**
 * How far an arrow moves or resizes the crop, in board units.
 */
export const CROP_STEP = 1;

/**
 * How far an arrow moves or resizes the crop with Shift held, in board units.
 */
export const CROP_STEP_WITH_SHIFT = 10;

/**
 * What an arrow key asks of the crop: along `x` and `y` (each -1, 0 or 1), `units` board units,
 * resizing it rather than moving it when `resize` is set.
 */
export interface CropNudge {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
  readonly units: number;
  readonly resize: boolean;
}

/**
 * The arrow keys, each as the direction it asks for.
 */
const ARROWS: Readonly<Record<string, { readonly x: -1 | 0 | 1; readonly y: -1 | 0 | 1 }>> = Object
  .freeze({
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
  });

/**
 * What `key` with these modifiers asks of the crop, or null for any key that is not an arrow, or an
 * arrow with Alt held, which is the board's.
 */
export function cropNudge(
  key: string,
  modifiers: {
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey: boolean;
  },
): CropNudge | null {
  if (!Object.hasOwn(ARROWS, key) || modifiers.altKey) return null;
  const direction = ARROWS[key];
  if (direction === undefined) return null;
  return {
    ...direction,
    units: modifiers.shiftKey ? CROP_STEP_WITH_SHIFT : CROP_STEP,
    resize: modifiers.ctrlKey || modifiers.metaKey,
  };
}

/**
 * The crop after `nudge`, for a picture whose box is `picture` board units across, its sides held
 * to at least `min` shares, keeping `ratio` (a height to width in shares) when a preset holds one.
 * The crop itself when the picture has no size or a number is not finite.
 */
export function nudgedCrop(
  rect: ImageCrop,
  nudge: CropNudge,
  picture: { readonly w: number; readonly h: number },
  limits: {
    readonly min: { readonly w: number; readonly h: number };
    readonly ratio: number | null;
  },
): ImageCrop {
  if (!(picture.w > 0) || !(picture.h > 0) || !Number.isFinite(picture.w + picture.h)) return rect;
  if (!(nudge.units > 0) || !Number.isFinite(nudge.units)) return rect;
  const across = (nudge.x * nudge.units) / picture.w;
  const down = (nudge.y * nudge.units) / picture.h;
  if (!nudge.resize) return moveCrop(rect, { x: across, y: down });
  let next = rect;
  if (nudge.x !== 0) next = dragHandle(next, "e", { x: across, y: 0 }, limits.min, limits.ratio);
  if (nudge.y !== 0) next = dragHandle(next, "s", { x: 0, y: down }, limits.min, limits.ratio);
  return next;
}
