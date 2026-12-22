/**
 * @module
 * The camera of an end strip (agent chat step 3, docs/features/agent-chat.md section 7.6): where
 * the camera goes when a strip at the window's end takes room from the canvas, and when it gives
 * the room back. Every function is pure, so the refit is tested without a screen.
 *
 * The refit keeps what the person was looking at in the room that is left. When the view is bound
 * by its width the zoom becomes the old zoom times the new width over the old, so the content
 * that fitted still fits (the reference whiteboard's 67% became 48%); when it is bound by its
 * height the zoom stays. The board point at the middle of the room that was shown goes to the
 * middle of the room that is left, so a board centered in the view stays centered, then the blocks
 * that were in view are moved sideways the least that keeps them in the room, the selection on
 * screen is kept in view first, and the zoom never goes below the board's minimum.
 *
 * ```mermaid
 * flowchart LR
 *   NOW["Camera, the region shown now"] --> REFIT["refitCamera"]
 *   TARGET["The region shown after"] --> REFIT
 *   FOCUS["Selection and content"] --> REFIT
 *   REFIT --> NEXT["Camera to glide to"]
 *   NEXT --> SHIFT["endShift: the layout moved the canvas's start"]
 * ```
 */
import { type Camera, clampZoom, type Rect } from "./camera.ts";

/**
 * The size of the part of the canvas the person sees, in screen pixels.
 */
export interface EndSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The part of the canvas the person sees: where it starts (the strip hides the start side in a
 * right to left language) and how wide it is, in the canvas's own pixels.
 */
export interface EndRegion {
  readonly offset: number;
  readonly width: number;
}

/**
 * What the refit keeps in view, in board units: the selection and the content on screen. Either is
 * null when there is none.
 */
export interface EndFocus {
  readonly selection: Rect | null;
  readonly content: Rect | null;
}

/**
 * How far a kept selection stays inside the room's edges, in screen pixels (`chrome-inset`, 8; the canvas does not import the kit's root).
 */
export const KEEP_MARGIN = 8;

/**
 * Whether `value` is a finite number.
 */
function finite(value: number): boolean {
  return Number.isFinite(value);
}

/**
 * Whether a camera is made of finite numbers and a zoom above zero.
 */
function sound(camera: Camera): boolean {
  return finite(camera.x) && finite(camera.y) && finite(camera.zoom) && camera.zoom > 0;
}

/**
 * Whether a region is a width above zero at a start that is not negative, both finite.
 */
function soundRegion(region: EndRegion): boolean {
  return finite(region.offset) && finite(region.width) && region.offset >= 0 && region.width > 0;
}

/**
 * Whether the view is bound by its width: the content is wider against the room's width than it
 * is tall against its height. No content, or a content with no size, is read as width bound, as a
 * board with nothing on it follows the width.
 */
export function isWidthBound(content: Rect | null, room: EndSize): boolean {
  if (content === null || !(content.w > 0) || !(content.h > 0)) return true;
  if (!(room.width > 0) || !(room.height > 0)) return true;
  return content.w / room.width >= content.h / room.height;
}

/**
 * Moves `start` (a rectangle's near edge on screen, `length` long) the least that puts it inside
 * `low` and `high`: the near edge when it is too long to fit (the selection's own use). Answers
 * the distance to move.
 */
function keepWithin(start: number, length: number, low: number, high: number): number {
  if (length > high - low) return low - start;
  if (start < low) return low - start;
  if (start + length > high) return high - (start + length);
  return 0;
}

/**
 * `camera` moved sideways the least that puts the blocks that were in view (`content`) inside the
 * room `to`, when the strip takes the start side (#3095). Scaling about the middle of the room
 * alone leaves the blocks at the start under the strip, as in a right to left language the
 * leftmost card was covered. A strip at the end leaves the camera as the pivot made it, and so
 * does a view wider than the room, where nothing fits whole. A content that is not finite changes
 * nothing.
 */
function keepContentAcross(
  camera: Camera,
  old: Camera,
  from: EndRegion,
  to: EndRegion,
  content: Rect | null,
): Camera {
  // Only a strip that takes the start side (the room's start moves, as in a right to left language)
  // covers the first blocks; a strip at the end leaves the camera as the pivot made it.
  if (!(to.offset > from.offset)) return camera;
  if (content === null || ![content.x, content.w].every(finite) || !(content.w > 0)) return camera;
  // Only the part of the content that was on screen is kept: a block cut by the old view's edge
  // was not wholly in view, so its overhang must not push the camera.
  const seenFrom = old.x + from.offset / old.zoom;
  const seenTo = seenFrom + from.width / old.zoom;
  const start = Math.max(content.x, seenFrom);
  const end = Math.min(content.x + content.w, seenTo);
  if (!(end > start) || (end - start) * camera.zoom > to.width) return camera;
  const along = keepWithin(
    (start - camera.x) * camera.zoom,
    (end - start) * camera.zoom,
    to.offset,
    to.offset + to.width,
  );
  return { ...camera, x: camera.x - along / camera.zoom };
}

/**
 * The part of `content` along the canvas's width that `old` showed through `from`, as its start
 * and end in board units; null when the content is not finite or none of it was in view. A block
 * cut by the old view's edge was not wholly in view, so its overhang is left out.
 */
function seenAcross(
  old: Camera,
  from: EndRegion,
  content: Rect | null,
): { readonly start: number; readonly end: number } | null {
  if (content === null || ![content.x, content.w].every(finite) || !(content.w > 0)) return null;
  const seenFrom = old.x + from.offset / old.zoom;
  const seenTo = seenFrom + from.width / old.zoom;
  const start = Math.max(content.x, seenFrom);
  const end = Math.min(content.x + content.w, seenTo);
  return end > start ? { start, end } : null;
}

/**
 * The zoom at which the part of the content that was in view fits the room `to` with the kept
 * margin on both sides, when `zoom` is too large for it, else `zoom` (#3095, ADR-0629). A width
 * bound view already scales to the room; a height bound one keeps its zoom, and a board that fitted
 * the whole canvas but is wider than the room the strip leaves was cropped by it. Never above
 * `zoom`, and never below the board's minimum.
 */
function zoomToFit(
  zoom: number,
  seen: { readonly start: number; readonly end: number } | null,
  to: EndRegion,
): number {
  if (seen === null) return zoom;
  const room = to.width - 2 * KEEP_MARGIN;
  const length = seen.end - seen.start;
  if (!(room > 0) || !(length * zoom > room)) return zoom;
  return clampZoom(Math.min(zoom, room / length));
}

/**
 * The camera that shows the region `to` of a canvas that shows the region `from` through
 * `camera` now, `height` pixels tall. A camera, region or focus that is not finite leaves the
 * camera as it is.
 */
export function refitCamera(
  camera: Camera,
  from: EndRegion,
  to: EndRegion,
  height: number,
  focus: EndFocus,
): Camera {
  if (!sound(camera) || !soundRegion(from) || !soundRegion(to) || !(height > 0)) return camera;
  const widthBound = isWidthBound(focus.content, { width: from.width, height });
  const scaled = clampZoom(widthBound ? camera.zoom * (to.width / from.width) : camera.zoom);
  // Content in view that the room cannot hold at that zoom is zoomed out to fit, and centered in the
  // room, whichever way the view was bound (#3095).
  const seen = seenAcross(camera, from, focus.content);
  const zoom = zoomToFit(scaled, seen, to);
  const fitted = zoom < scaled && seen !== null;
  // The board point under the middle of the room that was shown goes to the middle of the room
  // that is left, so a board centered in the old view is centered in the new one (#3162).
  const was = from.offset + from.width / 2;
  const pivot = to.offset + to.width / 2;
  const middle = { x: was / camera.zoom + camera.x, y: height / 2 / camera.zoom + camera.y };
  const centerX = fitted ? (seen.start + seen.end) / 2 : middle.x;
  let refit: Camera = { x: centerX - pivot / zoom, y: middle.y - height / 2 / zoom, zoom };
  refit = keepContentAcross(refit, camera, from, to, focus.content);
  const selection = focus.selection;
  if (selection !== null && [selection.x, selection.y, selection.w, selection.h].every(finite)) {
    // The selection comes first: it moves the view the least that keeps it inside the room.
    const left = (selection.x - refit.x) * zoom;
    const top = (selection.y - refit.y) * zoom;
    const along = keepWithin(
      left,
      selection.w * zoom,
      to.offset + KEEP_MARGIN,
      to.offset + to.width - KEEP_MARGIN,
    );
    const down = keepWithin(top, selection.h * zoom, KEEP_MARGIN, height - KEEP_MARGIN);
    refit = { x: refit.x - along / zoom, y: refit.y - down / zoom, zoom };
  }
  return refit;
}

/**
 * How far the camera moves, in board units, when the layout moves the canvas's start by
 * `offset` screen pixels toward the end (the strip is on the start side in a right to left
 * language), so the content keeps its place on screen. 0 when it is not a finite distance.
 */
export function endShift(offset: number, zoom: number): number {
  if (!finite(offset) || !finite(zoom) || zoom <= 0) return 0;
  return offset / zoom;
}
