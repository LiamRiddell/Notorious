/**
 * @module
 * A drawing's ink and its points in its box (#167, ADR-0106), as the core reads the data a stroke
 * stores: its style's ink (`border`), the line's width (`borderWidth`) and what drew it (`pen`),
 * and its raw points (strokePoints.ts) scaled from their own bounds into the block's box. The pen
 * draws opaque and the highlighter at 35 percent unless the stroke sets its own opacity
 * (`strokeOpacity`, 0.1 to 1, #1899), and its flips, which mirror its points in its box. The stroke's definition and its writers are the
 * drawings plugin's (ADR-0390); these readers stay the core's, since the scene's live ink, the
 * eraser and the plugin's drawing and card all read them, whatever the switch.
 */
import type { PenTool } from "@notorious/protocol";
import type { Block } from "./block.ts";
import { strokeBounds, type StrokePoint, strokePointsOf } from "./strokePoints.ts";

/**
 * What drawing a stroke needs: its size, its style and its points (a list the scene keeps whole).
 */
export interface StrokeShape {
  readonly w: number;
  readonly h: number;
  readonly style: Block["style"];
  readonly points?: readonly number[];
  readonly flipX?: boolean;
  readonly flipY?: boolean;
}

/**
 * How opaque the highlighter draws until a drawing sets its own: the design token
 * `highlighter-opacity` (a test holds the two together), as the reference whiteboard draws it.
 */
export const HIGHLIGHTER_OPACITY = 0.35;

/**
 * How opaque each tool draws when its drawing sets no opacity of its own: the pen fully, the
 * highlighter at the token's 35 percent.
 */
export const PEN_OPACITY: Readonly<Record<PenTool, number>> = Object.freeze({
  pen: 1,
  highlighter: HIGHLIGHTER_OPACITY,
});

/**
 * The least opaque a drawing may be set, a tenth, so it never vanishes.
 */
export const MINIMUM_STROKE_OPACITY = 0.1;

/**
 * A new pen line's width in board units.
 */
export const PEN_WIDTH = 4;

/**
 * A new highlighter line's width in board units.
 */
export const HIGHLIGHTER_WIDTH = 16;

/**
 * What a stroke is drawn with: its tool, its width and how opaque it draws, which is its own
 * opacity when it sets one in range, else its tool's.
 */
export function strokeInk(
  block: Pick<Block, "style">,
): { readonly pen: PenTool; readonly width: number; readonly opacity: number } {
  const pen = block.style.pen ?? "pen";
  const own = block.style.strokeOpacity;
  const inRange = typeof own === "number" && own >= MINIMUM_STROKE_OPACITY && own <= 1;
  return {
    pen,
    width: block.style.borderWidth ?? PEN_WIDTH,
    opacity: inRange ? own : PEN_OPACITY[pen],
  };
}

/**
 * The size a stroke was drawn at: from its corner to its points' far side, half its line's width
 * beyond, which "Scale to original size" brings it back to. Null for a stroke with no points.
 */
export function strokeNaturalSize(
  block: Omit<StrokeShape, "w" | "h">,
): { readonly w: number; readonly h: number } | null {
  const bounds = strokeBounds(strokePointsOf(block.points ?? []), strokeInk(block).width / 2);
  if (bounds === null) return null;
  return { w: Math.max(1, bounds.x + bounds.w), h: Math.max(1, bounds.y + bounds.h) };
}

/**
 * A stroke's points placed in its box as it is drawn now: scaled from the box they were drawn in
 * (their own bounds grown by half the line's width) to the block's size, so a resize scales the
 * drawing whole. Board units from the block's top left corner.
 */
export function strokePointsInBox(
  block: StrokeShape,
): StrokePoint[] {
  const points = strokePointsOf(block.points ?? []);
  const drawn = strokeNaturalSize(block);
  if (drawn === null) return points;
  const scaleX = block.w / drawn.w;
  const scaleY = block.h / drawn.h;
  const flipX = block.flipX === true;
  const flipY = block.flipY === true;
  if (scaleX === 1 && scaleY === 1 && !flipX && !flipY) return points;
  // A flip mirrors the points about the middle of the box, within the same box (ADR-0218).
  return points.map((point) => ({
    ...point,
    x: flipX ? block.w - point.x * scaleX : point.x * scaleX,
    y: flipY ? block.h - point.y * scaleY : point.y * scaleY,
  }));
}
