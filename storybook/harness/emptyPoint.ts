/// <reference lib="dom" />
/**
 * @module
 * The point a play clicks to add a block on the empty board (#1114). A person adds a block where
 * they point, in view and clear of the rail, so a story that fakes it does the same: the point
 * nearest the middle of the screen with room around it for a block, clear of the other blocks and
 * of the board's own chrome (the rail, the title, the people bar, the view controls). When the
 * board has no such room the search falls back to any empty point, as before.
 */
import type { Camera, Rect } from "@notorious/canvas";
import { emptyScreenPoint, type RoomRequest, roomyScreenPoint } from "./screenGeometry.ts";

/**
 * The rooms a click may ask for, the roomiest first: the largest block a click adds, a large
 * sticky (400 by 400) with a margin; then a link card as an embed (320 by 180) or a shape or
 * sticky at 100% zoom; then smaller rooms for a crowded board, a wide link card and a sticky
 * zoomed out.
 */
export const BLOCK_ROOMS: readonly RoomRequest["room"][] = Object.freeze([
  Object.freeze({ w: 440, h: 440 }),
  Object.freeze({ w: 360, h: 280 }),
  Object.freeze({ w: 260, h: 260 }),
  Object.freeze({ w: 220, h: 220 }),
  Object.freeze({ w: 340, h: 120 }),
  Object.freeze({ w: 160, h: 120 }),
]);

/**
 * The parts of the board's chrome that float over the canvas, marked `data-region`, as rectangles
 * on the screen from the canvas's top left corner.
 */
export function chromeRects(canvas: HTMLElement): Rect[] {
  const origin = canvas.getBoundingClientRect();
  const rects: Rect[] = [];
  for (const region of document.querySelectorAll<HTMLElement>("[data-region]")) {
    if (region === canvas || region.contains(canvas)) continue;
    const box = region.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    rects.push({ x: box.left - origin.left, y: box.top - origin.top, w: box.width, h: box.height });
  }
  return rects;
}

/**
 * A point on the board to click that has room for a new block around it, in view and clear of the
 * chrome, the roomiest room the board has; else any empty point; else undefined.
 */
export function pointWithRoom(
  camera: Camera,
  drawn: readonly Rect[],
  canvas: HTMLElement,
): ReturnType<typeof emptyScreenPoint> {
  const { clientWidth: width, clientHeight: height } = canvas;
  const blocked = chromeRects(canvas);
  for (const room of BLOCK_ROOMS) {
    const point = roomyScreenPoint(camera, drawn, width, height, { room, blocked });
    if (point !== undefined) return point;
  }
  return emptyScreenPoint(camera, drawn, width, height);
}
