/**
 * @module
 * Pinning a frame's name to the visible edge of its frame (#1116). A name sits in a band above
 * its frame's top left corner; zoomed in far enough that corner is off screen and the name with
 * it. The pin works out, from numbers the scene already has (the frame's rectangle, the camera
 * and the canvas size), how far to slide the name right and down, and how wide it is on screen,
 * so it stays on the part of the frame that is visible, as the reference whiteboard keeps a name on
 * its frame. It is pure arithmetic: nothing is read from the page, so a pan or zoom costs a few
 * multiplications per name on screen.
 */
import type { Camera, Rect } from "./camera.ts";

/**
 * Where a name sits relative to where its frame's corner would put it, in screen pixels.
 */
export interface NamePin {
  /**
   * How far right and down the name slides from the frame's top left corner, 0 when the corner
   * is on screen (a field kept whole on screen may slide left too, when only the frame's
   * left edge is near the canvas's right).
   */
  readonly dx: number;
  readonly dy: number;
  /**
   * How wide the name is on screen: the visible part of the frame's width, or all of it.
   */
  readonly width: number;
}

/**
 * What a pin is worked out from.
 */
export interface PinInput {
  /**
   * The frame's rectangle, in board units.
   */
  readonly rect: Rect;
  readonly camera: Camera;
  /**
   * The canvas size, in screen pixels.
   */
  readonly viewport: { readonly width: number; readonly height: number };
  /**
   * The name's height on screen.
   */
  readonly band: number;
  /**
   * The narrowest the name is held to on screen, a field being typed in, so its caret has room;
   * 0 for a name only read. Never wider than the frame.
   */
  readonly minimum: number;
  /**
   * Whether the name also stays inside the canvas on the right and at the bottom: a field being
   * typed in must be whole on screen, where a name only read may run on past the edge.
   */
  readonly whole: boolean;
}

/**
 * Whether every number is finite.
 */
function finite(values: readonly number[]): boolean {
  return values.every(Number.isFinite);
}

/**
 * The name's pin, or null when the numbers are not ones a name can be drawn at (a rectangle,
 * camera or canvas that is not finite, a zoom or size at or below 0), in which case the name is
 * left where its corner puts it. A name only read stays on its frame; a field kept
 * `whole` on the canvas puts the canvas first, and so may reach past a frame that has only a
 * sliver on screen. A frame wholly off screen keeps its name at its corner, where nothing is
 * drawn for it, and a frame narrower than `minimum` gives the field the frame's own width.
 */
export function pinName(input: PinInput): NamePin | null {
  const { rect, camera, viewport, band, minimum, whole } = input;
  const { zoom } = camera;
  if (!finite([rect.x, rect.y, rect.w, rect.h, camera.x, camera.y, zoom, band, minimum])) {
    return null;
  }
  if (!finite([viewport.width, viewport.height]) || zoom <= 0 || band <= 0) return null;
  if (rect.w < 0 || rect.h < 0 || viewport.width <= 0 || viewport.height <= 0) return null;
  const left = (rect.x - camera.x) * zoom;
  const nameTop = (rect.y - camera.y) * zoom - band;
  const width = rect.w * zoom;
  const right = left + width;
  const bottom = nameTop + band + rect.h * zoom;
  const natural: NamePin = { dx: 0, dy: 0, width };
  const reachRight = whole ? Math.min(right, viewport.width) : right;
  // Sliding right from the left edge of the canvas, as far as the frame's visible part is wide.
  const wanted = Math.min(width, Math.max(minimum, 0));
  const visible = Math.max(reachRight - Math.max(left, 0), wanted);
  const nameWidth = Math.min(width, visible, whole ? viewport.width : Number.POSITIVE_INFINITY);
  if (!finite([right, bottom, nameWidth])) return null;
  if (nameWidth <= 0) return natural;
  const inFrame = Math.min(Math.max(left, 0), right - nameWidth);
  const pinnedLeft = whole ? Math.max(Math.min(inFrame, viewport.width - nameWidth), 0) : inFrame;
  const lowest = whole ? Math.min(bottom - band, viewport.height - band) : bottom - band;
  const pinnedTop = Math.min(Math.max(nameTop, 0), Math.max(lowest, nameTop));
  const dx = pinnedLeft - left;
  const dy = Math.max(pinnedTop - nameTop, 0);
  // Numbers so large that the sums overflow give no pin, not a name placed at Infinity.
  return finite([dx, dy]) ? { dx, dy, width: nameWidth } : null;
}

/**
 * Whether a pin moves the name from its corner.
 */
export function isPinned(pin: NamePin | null): boolean {
  return pin !== null && (pin.dx !== 0 || pin.dy !== 0);
}

/**
 * Whether two pins draw the name in the same place.
 */
export function samePin(one: NamePin | null, other: NamePin | null): boolean {
  if (one === null || other === null) return one === other;
  return one.dx === other.dx && one.dy === other.dy && one.width === other.width;
}
