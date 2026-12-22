/**
 * @module
 * The overlay's hover line and find rings (#99, #210, #1825), drawn on the block's true edge when
 * the kind has one (an oval, a rhombus, a stroke) and on its box with rounded corners otherwise.
 * The hover line is drawn every frame the pointer rests on a block and fades in and out, so it
 * draws from kept objects and kept color strings and allocates nothing.
 *
 * ```mermaid
 * flowchart LR
 *   HOVER["Hover: rect, radius, ring"] --> KEPT["One kept rectangle and paint"]
 *   KEPT --> LINES["strokeLines: box or ring, halo inside"]
 *   FOUND["Find matches"] --> GAP["Ring find-ring-gap outside the edge"]
 *   GAP --> LINES2["Halo under, line over"]
 * ```
 */
import type { OutlineRing } from "./blocks/drawing.ts";
import type { Camera, Rect } from "./camera.ts";
import { RING_POINT_BUDGET, traceRing } from "./outlineRing.ts";
import { clampAlpha, cssColor } from "./overlay/overlayShapes.ts";
import { type LinePaint, type OutlineRect, strokeLines } from "./overlayLines.ts";
import { ringLine, traceSelectionLine } from "./selectionLine.ts";

/**
 * The same shape with its fields writable, for the objects kept between frames.
 */
type Writable<T> = { -readonly [Key in keyof T]: T[Key] };

/**
 * The one rectangle and the one paint the hover line is drawn from, set again each frame.
 */
const HOVER_RECT: Writable<OutlineRect> = { x: 0, y: 0, w: 0, h: 0, radius: 0, ring: undefined };
const HOVER_RECTS: readonly OutlineRect[] = Object.freeze([HOVER_RECT]);
const HOVER_PAINT: Writable<LinePaint> = { width: 1, line: "", halo: null, inset: 0, outset: 0 };

/**
 * What a hover line is drawn from: the block's box, the radius of its corners in board units and
 * its true edge when it has one.
 */
export interface HoverLine {
  readonly rect: Rect;
  readonly radius?: number | undefined;
  readonly ring?: OutlineRing | undefined;
}

/**
 * How a hover line is painted: its width in pixels, its color and its halo's as CSS colors, and
 * how far outside the block a line round a thin drawing sits, in pixels.
 */
export interface HoverPaint {
  readonly width: number;
  readonly line: string;
  readonly halo: string;
  readonly outset: number;
}

/**
 * Strokes the hover line of a block: on its true edge, or on its box following its corners, with
 * the halo just inside it. A thin drawing's line sits `outset` pixels outside its ink, never on
 * it. Nothing is allocated.
 */
export function strokeHover(
  context: CanvasRenderingContext2D,
  camera: Camera,
  hover: HoverLine,
  paint: HoverPaint,
): void {
  HOVER_RECT.x = hover.rect.x;
  HOVER_RECT.y = hover.rect.y;
  HOVER_RECT.w = hover.rect.w;
  HOVER_RECT.h = hover.rect.h;
  HOVER_RECT.radius = hover.radius ?? 0;
  HOVER_RECT.ring = hover.ring;
  HOVER_RECT.outset = hover.ring?.thin === true;
  HOVER_PAINT.width = paint.width;
  HOVER_PAINT.line = paint.line;
  HOVER_PAINT.halo = paint.halo;
  HOVER_PAINT.outset = paint.outset;
  strokeLines(context, camera, HOVER_RECTS, HOVER_PAINT);
}

/**
 * A match of the find bar as it is ringed: its box, whether it is the current one, the radius of
 * its corners in board units and its true edge when it has one.
 */
export interface FoundMark {
  readonly rect: Rect;
  readonly current: boolean;
  readonly radius?: number | undefined;
  readonly ring?: OutlineRing | undefined;
}

/**
 * How the find rings are sized: `find-ring-gap` outside the block, `find-ring-width` wide and
 * `find-ring-width-current` for the current match.
 */
export interface FoundSizes {
  readonly findRingGap: number;
  readonly findRingWidth: number;
  readonly findRingWidthCurrent: number;
}

/**
 * Rings each match in the find color over a halo of the canvas's color so it shows on any fill:
 * round its true edge when it has one, within the frame's points of rings, and round its box
 * following its corners otherwise (#1809, #1825).
 */
export function drawFoundRings(
  context: CanvasRenderingContext2D,
  camera: Camera,
  found: readonly FoundMark[],
  sizes: FoundSizes,
  colors: { readonly color: string; readonly halo: string },
): void {
  let left = RING_POINT_BUDGET;
  for (const mark of found) {
    const width = mark.current ? sizes.findRingWidthCurrent : sizes.findRingWidth;
    const points = mark.ring === undefined ? 0 : mark.ring.points.length / 2;
    const followsEdge = mark.ring !== undefined && points >= 3 && points <= left;
    if (followsEdge) left -= points;
    const line = followsEdge
      ? null
      : ringLine(camera, mark.rect, mark.radius ?? 0, { gap: sizes.findRingGap, width });
    if (!followsEdge && line === null) continue;
    for (
      const [lineWidth, strokeStyle] of [[width + 2, colors.halo], [width, colors.color]] as const
    ) {
      context.lineWidth = lineWidth;
      context.strokeStyle = strokeStyle;
      context.beginPath();
      if (line !== null) traceSelectionLine(context, line);
      else if (mark.ring !== undefined) {
        // The path runs half the ring's width inside its outer edge, as a box's does.
        traceRing(context, camera, mark.rect, mark.ring, sizes.findRingGap + width / 2);
      }
      context.stroke();
    }
  }
}

/**
 * How opaque the find rings are while they fade in (#1914), 0 to 1; 1 when absent.
 */
export interface FoundFade {
  readonly findAlpha?: number | undefined;
}

/**
 * Draws the frame's find rings on their fade (#1914): nothing when there are no matches, else
 * `drawFoundRings` in the find color `find` over a halo of `halo`, at the frame's `findAlpha`.
 */
export function drawFound(
  context: CanvasRenderingContext2D,
  frame: FoundFade & { readonly camera: Camera; readonly found?: readonly FoundMark[] | undefined },
  sizes: FoundSizes,
  find: number,
  halo: number,
): void {
  if (frame.found === undefined || frame.found.length === 0) return;
  context.globalAlpha = clampAlpha(frame.findAlpha);
  drawFoundRings(context, frame.camera, frame.found, sizes, {
    color: keptColor(find),
    halo: keptColor(halo),
  });
  context.globalAlpha = 1;
}

/**
 * The CSS colors made so far by number, so a color drawn every frame is made once.
 */
const COLORS = new Map<number, string>();

/**
 * `color` as a CSS color, made once and kept: the same string comes back every frame.
 */
export function keptColor(color: number): string {
  const known = COLORS.get(color);
  if (known !== undefined) return known;
  const made = cssColor(color);
  if (COLORS.size >= 64) COLORS.clear();
  COLORS.set(color, made);
  return made;
}

/**
 * The dash of a group's hover line, 4 pixels on and 4 off (rule G3), kept so a frame makes none.
 */
export const HOVER_DASH: number[] = [4, 4];

/**
 * No dash, kept so ending one makes no array.
 */
export const NO_DASH: number[] = [];

/**
 * The one paint a hover line is drawn from, set again by each call.
 */
const KEPT_PAINT: Writable<HoverPaint> = { width: 1, line: "", halo: "", outset: 0 };

/**
 * The hover paint with these values: the same object every call, so a frame makes none. Use it at
 * once, as `strokeHover` does.
 */
export function hoverPaint(width: number, line: string, halo: string, outset: number): HoverPaint {
  KEPT_PAINT.width = width;
  KEPT_PAINT.line = line;
  KEPT_PAINT.halo = halo;
  KEPT_PAINT.outset = outset;
  return KEPT_PAINT;
}
