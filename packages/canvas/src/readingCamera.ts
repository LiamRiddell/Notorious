/**
 * @module
 * Where the camera goes when an edit zooms in so its text can be read (#1577). The zoom keeps
 * the edited block inside the room the board shows clear of the chrome over it (the tool rail,
 * the panels), not merely somewhere on the canvas: the block is centered in that room at the
 * reading zoom, or at the closest zoom that keeps it whole while its text is still readable. A
 * block too big to be whole in the room at a readable zoom keeps its top left corner, where its
 * editor starts, inside the room. Every function here is pure.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["An edit opens on small text"] --> TARGET["readingZoom: the zoom to read it"]
 *   CHROME["safeArea: the canvas less the rail and panels"] --> ROOM["The room"]
 *   TARGET --> CAMERA["readingCamera"]
 *   ROOM --> CAMERA
 *   CAMERA -->|"fits whole"| WHOLE["Centered in the room"]
 *   CAMERA -->|"too big"| START["Its top left corner inside the room"]
 * ```
 */
import { type Camera, clampZoom, type Rect } from "./camera.ts";

/**
 * How far inside the room, in screen pixels, the edited block is kept from its edges: the margin
 * the caret keeps from the canvas's edge (CARET_MARGIN in scene.ts), so the caret at the block's
 * edge needs no pan once the zoom lands.
 */
export const READING_ROOM_MARGIN = 40;

/**
 * The room less READING_ROOM_MARGIN on every side, or the room itself when it is too small to
 * keep one.
 */
function innerRoom(room: Rect): Rect {
  const margin = READING_ROOM_MARGIN;
  if (room.w <= margin * 2 || room.h <= margin * 2) return room;
  return { x: room.x + margin, y: room.y + margin, w: room.w - margin * 2, h: room.h - margin * 2 };
}

/**
 * The camera's coordinate on one axis that puts a span starting at `start` and `size` long at
 * `zoom` inside a room starting at `roomStart` and `roomSize` long: centered when it fits, its
 * start at the room's start when it does not.
 */
function placed(start: number, size: number, roomStart: number, roomSize: number, zoom: number) {
  const drawn = size * zoom;
  const at = drawn <= roomSize ? roomStart + (roomSize - drawn) / 2 : roomStart;
  return start - at / zoom;
}

/**
 * Whether every value is a finite number.
 */
function finite(...values: readonly number[]): boolean {
  return values.every(Number.isFinite);
}

/**
 * The camera that shows block `rect` (in board units) at a zoom its text can be read inside
 * `room` (in the canvas's pixels): `target` is the zoom that brings the text to its reading size
 * and `least` the lowest zoom at which it is still readable. The closest zoom to `target` that
 * keeps the whole block in the room is taken when it is at least `least`; otherwise `target`
 * with the block's start in the room. Null when a number is not finite, a zoom is not above 0,
 * the block has no size, or the room has no area.
 */
export function readingCamera(
  camera: Camera,
  rect: Rect,
  target: number,
  least: number,
  room: Rect,
): Camera | null {
  const numbers = [camera.x, camera.y, camera.zoom, rect.x, rect.y, rect.w, rect.h, target, least];
  if (!finite(...numbers, room.x, room.y, room.w, room.h)) return null;
  if (camera.zoom <= 0 || target <= 0 || least <= 0 || rect.w < 0 || rect.h < 0) return null;
  if (room.w <= 0 || room.h <= 0) return null;
  const inner = innerRoom(room);
  // The zoom that keeps the whole block in the room: a block with no width or height fits at any.
  const fitsAt = Math.min(
    rect.w > 0 ? inner.w / rect.w : Infinity,
    rect.h > 0 ? inner.h / rect.h : Infinity,
  );
  const whole = Math.min(target, fitsAt);
  const zoom = clampZoom(whole >= least ? whole : target);
  return {
    x: placed(rect.x, rect.w, inner.x, inner.w, zoom),
    y: placed(rect.y, rect.h, inner.y, inner.h, zoom),
    zoom,
  };
}

/**
 * The smallest a block's text may be on screen, in pixels, when an edit opens on it; smaller
 * text is brought to READING_PIXELS first.
 */
export const READABLE_PIXELS = 9;

/**
 * How big an edit brings text that was too small to read, in pixels on screen.
 */
export const READING_PIXELS = 16;

/**
 * The furthest an edit zooms in to make its text readable: 400%.
 */
export const MAX_READING_ZOOM = 4;

/**
 * How long the camera eases to make an edit's text readable, in milliseconds.
 */
export const READING_MS = 150;

/**
 * How close to the canvas's edge, in screen pixels, the caret of an edit may come before the
 * camera pans to keep it in view.
 */
export const CARET_MARGIN = 40;

/**
 * How far to pan, in screen pixels along one axis, to bring a span that starts at `start` and
 * is `size` long at least CARET_MARGIN inside a canvas `room` long: negative towards the
 * start, 0 when it is already inside or the canvas is too small to keep a margin.
 */
export function revealShift(start: number, size: number, room: number): number {
  if (![start, size, room].every(Number.isFinite) || room < CARET_MARGIN * 2) return 0;
  if (start < CARET_MARGIN) return start - CARET_MARGIN;
  if (start + size > room - CARET_MARGIN) return start + size - (room - CARET_MARGIN);
  return 0;
}

/**
 * How much of a canvas `height` pixels high, whose top is `top` pixels down the page, is above
 * the bottom of the visual viewport `view`: the part the on-screen keyboard leaves showing
 * (#233). The whole height with no visual viewport, or one that cannot be read.
 */
export function visibleHeight(
  top: number,
  height: number,
  view: { readonly offsetTop: number; readonly height: number } | null,
): number {
  if (view === null || !Number.isFinite(top) || !Number.isFinite(height)) return height;
  const bottom = view.offsetTop + view.height;
  if (!Number.isFinite(bottom)) return height;
  return Math.max(0, Math.min(height, bottom - top));
}

/**
 * The zoom an edit brings text `textSize` board units high to so it can be read: when it would
 * be under READABLE_PIXELS on screen at `zoom`, the zoom where it is READING_PIXELS, at most
 * MAX_READING_ZOOM; null when it is readable already, or a size or zoom is no number above 0.
 */
export function readingZoom(textSize: number, zoom: number): number | null {
  const usable = (value: number) => Number.isFinite(value) && value > 0;
  if (!usable(textSize) || !usable(zoom) || textSize * zoom >= READABLE_PIXELS) return null;
  const target = clampZoom(Math.min(MAX_READING_ZOOM, READING_PIXELS / textSize));
  return target > zoom ? target : null;
}
