/**
 * @module
 * Where the camera goes for a match of the find bar (#210): the match is brought to the middle of
 * the room the chrome leaves free, at the zoom the board already has. Only a match that would be
 * hard to read there changes the zoom: one under 32 pixels across on screen, or one larger than
 * the room, is fitted instead, with 20% of its own size around it, within the zoom limits.
 *
 * ```mermaid
 * flowchart LR
 *   MATCH["The match's box on the board"] --> SIZE{"On screen: under 32 px,<br/>or larger than the room?"}
 *   SIZE -->|"no"| KEEP["Keep the zoom"]
 *   SIZE -->|"yes"| FIT["Zoom to fit it with 20% around"]
 *   KEEP & FIT --> CENTER["Put its middle in the middle of the room"]
 * ```
 */
import { type Camera, clampZoom, type Rect } from "@notorious/canvas";

/**
 * A match smaller than this on screen, in pixels along its longer side, is zoomed in on.
 */
export const MIN_MATCH_PIXELS = 32;

/**
 * How much of its own size is left around a match that is fitted: 20% on every side.
 */
export const FIT_PADDING = 0.2;

/**
 * Whether every number of a box is finite and its size is not below zero.
 */
function usable(box: Rect): boolean {
  return [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w >= 0 && box.h >= 0;
}

/**
 * The camera that shows the board box `match` in the middle of `room`, the screen rectangle the
 * chrome leaves free, starting from `camera`. A match or a room that cannot be used leaves the
 * camera as it is.
 */
export function cameraForMatch(given: Rect, camera: Camera, room: Rect): Camera {
  if (!usable(given) || !usable(room) || room.w === 0 || room.h === 0) return camera;
  if (!Number.isFinite(camera.zoom) || camera.zoom <= 0) return camera;
  // A straight connector is a line with no height: it is read as at least one unit across.
  const match = { ...given, w: Math.max(1, given.w), h: Math.max(1, given.h) };
  const along = Math.max(match.w, match.h) * camera.zoom;
  const tooSmall = along < MIN_MATCH_PIXELS;
  const tooLarge = match.w * camera.zoom > room.w || match.h * camera.zoom > room.h;
  const zoom = tooSmall || tooLarge
    ? clampZoom(Math.min(
      room.w / (match.w * (1 + FIT_PADDING * 2)),
      room.h / (match.h * (1 + FIT_PADDING * 2)),
    ))
    : clampZoom(camera.zoom);
  const middle = { x: room.x + room.w / 2, y: room.y + room.h / 2 };
  return {
    x: match.x + match.w / 2 - middle.x / zoom,
    y: match.y + match.h / 2 - middle.y / zoom,
    zoom,
  };
}
