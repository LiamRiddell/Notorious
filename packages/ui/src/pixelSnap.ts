/**
 * @module
 * Floating chrome on whole device pixels (#1790). A part moved by a fractional `translate` puts its
 * 1 px edges and its glyphs' lines between device pixels, so they look soft beside the reference
 * whiteboard's. Every placement of a floating part (the context toolbar, menus, the block header
 * layer) rounds its point here first: to the nearest multiple of `1 / devicePixelRatio`, so at 100%
 * a whole CSS pixel, at 150% a third of one, and always a whole device pixel.
 *
 * ```mermaid
 * flowchart LR
 *   PLACE["A placement in CSS pixels"] --> SNAP["snapToDevicePixels: round(value × ratio) ÷ ratio"]
 *   RATIO["devicePixelRatio, read and checked"] --> SNAP
 *   SNAP --> STYLE["translate or top in whole device pixels"]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";

/**
 * The farthest a coordinate is placed from the origin, in CSS pixels; a farther one is held here.
 */
export const MAX_SNAP_COORDINATE = 10_000_000;

/**
 * The largest device pixel ratio read; a display reporting more is drawn at this.
 */
export const MAX_PIXEL_RATIO = 16;

/**
 * Raised for a coordinate that is not a number, which no placement can draw.
 */
export class PixelSnapError extends ArgumentError {
  constructor(message: string) {
    super({ message });
    this.name = "PixelSnapError";
  }
}

/**
 * The device pixel ratio to snap to: `ratio` when given, else the page's. A ratio that is not a
 * positive finite number (a page with no window, a browser mid zoom) reads as 1, and one past
 * MAX_PIXEL_RATIO as that.
 */
export function pixelRatio(ratio?: unknown): number {
  const given = ratio === undefined ? Reflect.get(globalThis, "devicePixelRatio") : ratio;
  if (typeof given !== "number" || !Number.isFinite(given) || given <= 0) return 1;
  return Math.min(given, MAX_PIXEL_RATIO);
}

/**
 * `value` in CSS pixels rounded to the nearest whole device pixel at `ratio` (the page's when left
 * out). A half rounds up, as `Math.round` does, and minus zero is written as zero. A coordinate
 * past MAX_SNAP_COORDINATE is held there; one that is not a finite number is refused by name.
 */
export function snapToDevicePixels(value: number, ratio?: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    throw new PixelSnapError("A coordinate to place must be a number.");
  }
  const held = Math.max(-MAX_SNAP_COORDINATE, Math.min(MAX_SNAP_COORDINATE, value));
  const scale = pixelRatio(ratio);
  return Math.round(held * scale) / scale + 0;
}

/**
 * A point with both coordinates on whole device pixels.
 */
export function snapPointToDevicePixels(
  point: { readonly x: number; readonly y: number },
  ratio?: number,
): { x: number; y: number } {
  return { x: snapToDevicePixels(point.x, ratio), y: snapToDevicePixels(point.y, ratio) };
}
