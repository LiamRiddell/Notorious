/**
 * @module
 * Where a block's selection line is drawn on screen (ADR-0418, #1807): on the block's own edge
 * for a card, or `selection-offset-outset` pixels outside it for a sticky, a shape, a picture or
 * a drawing, as the reference whiteboard draws them, with corners that follow the block's own
 * radius plus the offset. The path runs half the line's width inside the outer edge, on whole
 * pixels, so a one pixel line is crisp at every zoom. A pure function of the camera, so the overlay
 * and the hit test of the handles read one answer.
 *
 * ```mermaid
 * flowchart LR
 *   RECT["Block rectangle, board units"] -->|"camera"| EDGE["Edge on screen, whole pixels"]
 *   EDGE -->|"offset: 0 inset, 16 outset"| OUTER["Outer edge of the line"]
 *   OUTER -->|"half the width in"| PATH["Path and its corner radius"]
 * ```
 */
import type { Camera, Rect } from "./camera.ts";

/**
 * A selection line on screen: the rectangle its path runs along and the radius of its corners,
 * in screen pixels.
 */
export interface SelectionLine extends Rect {
  readonly radius: number;
}

/**
 * The largest offset a line may sit outside its block, in screen pixels: a token that asks for
 * more is held to this, so a mistyped value never draws the line across the board.
 */
export const MAX_SELECTION_OFFSET = 64;

/**
 * A number from a token or a block held to `min` and `max`; `min` for anything that is not a
 * finite number.
 */
function held(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

/**
 * The line `width` screen pixels wide drawn `offset` pixels outside block `rect` (0 for on its
 * edge), its corners following `radius` board units at the camera's zoom plus the offset. A block
 * under two widths on screen is drawn two widths across, so a block of no size still shows. A
 * radius past half the line's shorter side is held to it, so the line is a pill and never folds
 * over itself; a radius that is not a number, or below 0, is a square corner. Null when the
 * camera or the rectangle is not finite, or so far out that its edges meet.
 */
export function selectionLine(
  camera: Camera,
  rect: Rect,
  look: { readonly width: number; readonly offset: number; readonly radius: number },
): SelectionLine | null {
  const { zoom } = camera;
  const given = [camera.x, camera.y, zoom, rect.x, rect.y, rect.w, rect.h];
  if (!given.every(Number.isFinite)) return null;
  const width = held(look.width, 1, 8);
  const offset = Math.round(held(look.offset, 0, MAX_SELECTION_OFFSET));
  // The block's edge on whole pixels, then pushed out by the offset.
  const left = Math.round((rect.x - camera.x) * zoom) - offset;
  const top = Math.round((rect.y - camera.y) * zoom) - offset;
  const right = Math.max(
    Math.round((rect.x + rect.w - camera.x) * zoom) + offset,
    left + width * 2,
  );
  const bottom = Math.max(
    Math.round((rect.y + rect.h - camera.y) * zoom) + offset,
    top + width * 2,
  );
  const line = {
    x: left + width / 2,
    y: top + width / 2,
    w: right - left - width,
    h: bottom - top - width,
  };
  // Past the float's precision, far off the board, the edges meet and there is no line to draw.
  if (![line.x, line.y, line.w, line.h].every(Number.isFinite) || line.w <= 0 || line.h <= 0) {
    return null;
  }
  // The corner of the outer edge is the block's radius on screen plus the offset; the path runs
  // half a width inside it.
  const outer = held(look.radius, 0, Number.MAX_VALUE) * zoom + (look.radius > 0 ? offset : 0);
  const radius = held(outer - width / 2, 0, Math.min(line.w, line.h) / 2);
  return { ...line, radius };
}

/**
 * `bounds` grown by `pixels` on screen at `zoom` on every side, in board units: the box a
 * selection's handles sit on when its line sits outside its blocks (ADR-0418). A zoom that is not
 * a number above 0 grows nothing.
 */
export function paddedBox(bounds: Rect, pixels: number, zoom: number): Rect {
  const pad = Number.isFinite(zoom) && zoom > 0 && Number.isFinite(pixels) ? pixels / zoom : 0;
  return { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + pad * 2, h: bounds.h + pad * 2 };
}

/**
 * Adds `line` to the context's current path: a rounded rectangle when it has a radius, a plain
 * one otherwise, so many lines can be stroked as one path.
 */
export function traceSelectionLine(
  context: Pick<CanvasRenderingContext2D, "roundRect" | "rect">,
  line: SelectionLine,
): void {
  if (line.radius > 0) context.roundRect(line.x, line.y, line.w, line.h, line.radius);
  else context.rect(line.x, line.y, line.w, line.h);
}

/**
 * How far outside a block's edge its selection line sits on screen, in pixels, for a kind whose
 * rules say `offset`: the look's outset for an outset kind, its inset (0) for every other.
 */
export function selectionOffsetOf(
  offset: "inset" | "outset",
  look: { readonly offsetInset: number; readonly offsetOutset: number },
): number {
  return offset === "outset" ? look.offsetOutset : look.offsetInset;
}

/**
 * A ring `width` pixels wide whose inner edge sits `gap` pixels outside block `rect` on screen,
 * following the block's corners `radius` board units round plus the gap; null off the grid.
 */
export function ringLine(
  camera: Camera,
  rect: Rect,
  radius: number,
  ring: { readonly gap: number; readonly width: number },
): SelectionLine | null {
  return selectionLine(camera, rect, { width: ring.width, offset: ring.gap + ring.width, radius });
}
