/**
 * @module
 * The size readout while resizing (#72): a pill in the selection blue under the box being resized,
 * reading its width and height in whole board units ("320 × 200"), as a design tool shows them. It
 * sits a little under the box's middle, stays on screen when the box's bottom is off it, and moves
 * above the dragged handle rather than cover it. Pure, so the overlay draws it and tests place it.
 *
 * ```mermaid
 * flowchart LR
 *   RESIZE["Resize gesture: box, handle"] --> TEXT["sizeText: 320 × 200"]
 *   TEXT --> PLACE["sizePillPlace: under the box, held on screen, clear of the handle"]
 *   PLACE --> OVERLAY["Overlay: one pill a frame"]
 * ```
 */
import { turnedBounds } from "@notorious/model/blocks";

/**
 * A rectangle in board units or screen pixels.
 */
export interface ReadoutRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * What the overlay draws for a resize under way: the text, the box it is under, and the point of
 * the dragged handle, all in board units.
 */
export interface SizeReadout {
  readonly text: string;
  readonly box: ReadoutRect;
  readonly handle: { readonly x: number; readonly y: number };
}

/**
 * The pill's height on screen, in pixels: `chip-sm` (design specification 4.13).
 */
export const SIZE_PILL_HEIGHT = 24;

/**
 * How far under the box the pill sits, in screen pixels.
 */
export const SIZE_PILL_GAP = 8;

/**
 * The room the pill keeps from the screen's edges, and from the dragged handle, in pixels.
 */
export const SIZE_PILL_MARGIN = 8;

/**
 * How far from the dragged handle the pill keeps, in screen pixels: the handle and the pointer on
 * it.
 */
export const HANDLE_CLEAR = 24;

/**
 * The largest size the readout writes: the board's largest block.
 */
export const LARGEST = 1e6;

/**
 * The readout of a box `w` by `h`: whole board units, `320 × 200`, or null for a size that is no
 * finite number at least zero, which a hostile preview may hold.
 */
export function sizeText(w: number, h: number): string | null {
  const whole = (side: number) =>
    Number.isFinite(side) && side >= 0 ? String(Math.round(Math.min(side, LARGEST))) : null;
  const width = whole(w);
  const height = whole(h);
  return width === null || height === null ? null : `${width} × ${height}`;
}

/**
 * What the size readout shows for the box `next` (#72): its width and height, under the upright
 * box around it when it is turned, with the dragged handle or the pointer at `handle`, the box a
 * resize makes or an add tool draws (ADR-0417 P2); null for a size that cannot be read.
 */
export function readoutOf(
  next: ReadoutRect,
  degrees: number | undefined,
  handle: { readonly x: number; readonly y: number },
): SizeReadout | null {
  const text = sizeText(next.w, next.h);
  return text === null ? null : { text, box: turnedBounds(next, degrees), handle };
}

/**
 * Where the pill `width` pixels wide goes on a screen `screen` big: centered under `box` (screen
 * pixels) by SIZE_PILL_GAP, held SIZE_PILL_MARGIN inside the screen, and above `handle` (screen
 * pixels) when it would cover it there. Null when anything is no finite number.
 */
export function sizePillPlace(
  box: ReadoutRect,
  handle: { readonly x: number; readonly y: number },
  width: number,
  screen: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } | null {
  const numbers = [
    box.x,
    box.y,
    box.w,
    box.h,
    handle.x,
    handle.y,
    width,
    screen.width,
    screen.height,
  ];
  if (!numbers.every(Number.isFinite)) return null;
  const hold = (value: number, low: number, high: number) =>
    Math.max(low, Math.min(Math.max(low, high), value));
  const x = hold(
    box.x + box.w / 2 - width / 2,
    SIZE_PILL_MARGIN,
    screen.width - width - SIZE_PILL_MARGIN,
  );
  const bottom = screen.height - SIZE_PILL_HEIGHT - SIZE_PILL_MARGIN;
  let y = hold(box.y + box.h + SIZE_PILL_GAP, SIZE_PILL_MARGIN, bottom);
  // A pill that would sit over the dragged handle, and the pointer on it, goes clear below it, or
  // above it when there is no room below.
  const over = (top: number) =>
    handle.x >= x - SIZE_PILL_MARGIN && handle.x <= x + width + SIZE_PILL_MARGIN &&
    handle.y >= top - HANDLE_CLEAR && handle.y <= top + SIZE_PILL_HEIGHT + SIZE_PILL_MARGIN;
  if (over(y)) {
    const below = handle.y + HANDLE_CLEAR;
    y = below <= bottom
      ? below
      : hold(handle.y - HANDLE_CLEAR - SIZE_PILL_HEIGHT, SIZE_PILL_MARGIN, bottom);
  }
  return { x: Math.round(x), y: Math.round(y) };
}
