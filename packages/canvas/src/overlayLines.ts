/**
 * @module
 * The overlay's lines round blocks (ADR-0418, #1807): each selected block's selection line, on its
 * edge or `selection-offset-outset` outside it as its kind says, with corners that follow the
 * block's radius on its edge; the box round several blocks; and the hover line, on the edge with
 * a one pixel halo in the canvas's color inside it. A selection line has no inner line, except
 * under More contrast, whose 2 px lines keep the halo. Every line of one call is one path, so
 * select all on a large board strokes twice, not thousands of times.
 */
import type { OutlineRing } from "./blocks/drawing.ts";
import type { Camera, Rect } from "./camera.ts";
import { RING_POINT_BUDGET, ringCost, traceRing } from "./outlineRing.ts";
import { type SelectionLine, selectionLine, traceSelectionLine } from "./selectionLine.ts";

/**
 * A rectangle the overlay outlines, with how its line is drawn: outside the edge (`outset`) or on
 * it, with corners of `radius` board units on its edge. A plain rectangle is outlined on its
 * edge with square corners. With a `ring`, the line follows the block's true edge instead of its
 * box (#1825), unless the frame is past its points of rings.
 */
export interface OutlineRect extends Rect {
  readonly outset?: boolean;
  readonly radius?: number;
  readonly ring?: OutlineRing | undefined;
}

/**
 * How a call's lines are painted: their width, color, the halo's color inside them (null for
 * none), and the screen offsets of an inset and an outset line.
 */
export interface LinePaint {
  readonly width: number;
  readonly line: string;
  readonly halo: string | null;
  readonly inset: number;
  readonly outset: number;
}

/**
 * The rectangle to stroke so a line `width` screen pixels wide lies on a board rectangle's own
 * edge, inside it, on whole pixels: the edges are rounded to the pixel grid and the path runs
 * half the width in from them. A rectangle under two widths on screen is drawn two widths
 * across, so a block of no size still shows. Null when anything is not a finite number.
 */
export function edgeLine(camera: Camera, rect: Rect, width: number): Rect | null {
  const { zoom } = camera;
  const given = [camera.x, camera.y, zoom, rect.x, rect.y, rect.w, rect.h, width];
  if (!given.every(Number.isFinite)) return null;
  const left = Math.round((rect.x - camera.x) * zoom);
  const top = Math.round((rect.y - camera.y) * zoom);
  const right = Math.max(Math.round((rect.x + rect.w - camera.x) * zoom), left + width * 2);
  const bottom = Math.max(Math.round((rect.y + rect.h - camera.y) * zoom), top + width * 2);
  const line = {
    x: left + width / 2,
    y: top + width / 2,
    w: right - left - width,
    h: bottom - top - width,
  };
  return [line.x, line.y, line.w, line.h].every(Number.isFinite) ? line : null;
}

/**
 * The one pixel halo just inside an edge line `width` wide, or null when the rectangle is too
 * small on screen to hold one.
 */
export function haloLine(line: Rect, width: number): Rect | null {
  const inset = width / 2 + 0.5;
  const halo = {
    x: line.x + inset,
    y: line.y + inset,
    w: line.w - inset * 2,
    h: line.h - inset * 2,
  };
  return halo.w > 0 && halo.h > 0 ? halo : null;
}

/**
 * The one pixel halo just inside a selection line `width` wide, its corners one step tighter, or
 * null when the line is too small on screen to hold one.
 */
export function haloOf(line: SelectionLine, width: number): SelectionLine | null {
  const inset = width / 2 + 0.5;
  const halo = haloLine(line, width);
  return halo === null ? null : { ...halo, radius: Math.max(0, line.radius - inset) };
}

/**
 * The screen size, 12 pixels along the longer side, under which a block's ring is drawn as its
 * box: the two cannot be told apart at that size, and tracing them is most of an overlay draw
 * when every block of a large board is selected (#3212).
 */
const RING_MIN_SCREEN_SIZE = 12;

/**
 * The cost of tracing `ring` round a block drawn as `rect`, or 0 when it has none, is too small on
 * screen to tell from its box, or `left` points of the frame's budget are not enough for it, so
 * it is drawn as its box. Every line that follows a ring asks here, a collaborator's included.
 */
export function ringCostWithin(
  rect: Pick<Rect, "w" | "h">,
  ring: OutlineRing | undefined,
  left: number,
  zoom: number,
): number {
  if (ring === undefined) return 0;
  // A shape under 12 pixels on its longer side has no edge to follow that its box does not show, and a
  // selection of thousands of them traces thousands of polygons a pointer move.
  if (Math.max(rect.w, rect.h) * zoom < RING_MIN_SCREEN_SIZE) return 0;
  const cost = ringCost(ring);
  return cost >= 3 && cost <= left ? cost : 0;
}

/**
 * Where a rectangle's line sits outside its edge on screen: `outset` or `inset` as its kind says.
 */
function offsetOf(rect: OutlineRect, paint: LinePaint): number {
  return rect.outset === true ? paint.outset : paint.inset;
}

/**
 * Adds the line of every rectangle in `rects` that follows its true edge to the current path, as
 * one closed polygon each, `shift` pixels further out than the line itself (negative for the halo,
 * which lies inside it). Returns nothing and allocates nothing.
 */
function traceRings(
  context: CanvasRenderingContext2D,
  camera: Camera,
  rects: readonly OutlineRect[],
  paint: LinePaint,
  shift: number,
): void {
  let left = RING_POINT_BUDGET;
  for (const rect of rects) {
    const cost = ringCostWithin(rect, rect.ring, left, camera.zoom);
    if (cost === 0 || rect.ring === undefined) continue;
    left -= cost;
    // The path runs half the line's width inside its outer edge, as a box's does.
    traceRing(context, camera, rect, rect.ring, offsetOf(rect, paint) - paint.width / 2 + shift);
  }
}

/**
 * Strokes the line of every rectangle in `rects` as one path, and then, when `paint` has a halo,
 * every halo just inside them as another: the lines never cover the halos. A rectangle with a
 * ring follows its true edge instead of its box, while the frame's points of rings last.
 */
export function strokeLines(
  context: CanvasRenderingContext2D,
  camera: Camera,
  rects: readonly OutlineRect[],
  paint: LinePaint,
): void {
  if (rects.length === 0) return;
  // Each box's line on screen, at its kind's offset and corners; none for one off the grid and
  // none for a rectangle whose ring is traced.
  const lines: SelectionLine[] = [];
  let left = RING_POINT_BUDGET;
  for (const rect of rects) {
    const cost = ringCostWithin(rect, rect.ring, left, camera.zoom);
    left -= cost;
    if (cost > 0) continue;
    const line = selectionLine(camera, rect, {
      width: paint.width,
      offset: offsetOf(rect, paint),
      radius: rect.radius ?? 0,
    });
    if (line !== null) lines.push(line);
  }
  context.lineWidth = paint.width;
  context.strokeStyle = paint.line;
  context.beginPath();
  for (const line of lines) traceSelectionLine(context, line);
  traceRings(context, camera, rects, paint, 0);
  context.stroke();
  if (paint.halo === null) return;
  context.lineWidth = 1;
  context.strokeStyle = paint.halo;
  context.beginPath();
  for (const line of lines) {
    const halo = haloOf(line, paint.width);
    if (halo !== null) traceSelectionLine(context, halo);
  }
  traceRings(context, camera, rects, paint, -(paint.width / 2 + 0.5));
  context.stroke();
}
