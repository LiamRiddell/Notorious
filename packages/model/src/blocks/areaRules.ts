/**
 * @module
 * Which blocks a rectangle on the board takes (#162), the one rule the pointer's marquee and the
 * `board.selection.area` command share. The touch rule is the ordinary marquee's: a card it
 * touches, edges included, and a frame only when it holds the whole frame, so a marquee drawn
 * inside a frame never takes the frame. The precise rule is the reference whiteboard's long press:
 * a block only when at least 90 percent of its box lies inside, whatever its kind, so the small
 * blocks lying on a large background block can be taken without it. A turned block (ADR-0104) is
 * taken by its turned outline, never by the upright box around it.
 *
 * ```mermaid
 * flowchart LR
 *   AREA["Rectangle"] --> MODE{"Mode"}
 *   MODE -->|"touch, card"| TOUCH["Touches it"]
 *   MODE -->|"touch, frame"| HOLDS["Holds it whole"]
 *   MODE -->|"precise"| SHARE["90 percent of its box inside"]
 * ```
 */
import type { MarqueeRule } from "./definition.ts";
import {
  clipToArea,
  polygonArea,
  polygonInArea,
  polygonTouches,
  turnedCorners,
  turns,
} from "./turning.ts";

/**
 * The two ways a rectangle takes blocks: the ordinary marquee's, and the long press's.
 */
export const AREA_MODES = Object.freeze(["touch", "precise"] as const);

/**
 * How a rectangle takes blocks.
 */
export type AreaMode = (typeof AREA_MODES)[number];

/**
 * The share of a block's box a precise rectangle must hold.
 */
export const PRECISE_SHARE = 0.9;

/**
 * A rectangle on the board, in board units, and for a turned block its angle in degrees clockwise
 * about its middle (ADR-0104).
 */
export interface AreaRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rotation?: number;
}

/**
 * Whether a rectangle can be measured: finite corners, a size of zero or more.
 */
export function isMeasurable(rect: AreaRect): boolean {
  return Number.isFinite(rect.x) && Number.isFinite(rect.y) && Number.isFinite(rect.x + rect.w) &&
    Number.isFinite(rect.y + rect.h) && rect.w >= 0 && rect.h >= 0;
}

/**
 * Whether two rectangles touch, edges included.
 */
export function touches(area: AreaRect, rect: AreaRect): boolean {
  return area.x <= rect.x + rect.w && rect.x <= area.x + area.w &&
    area.y <= rect.y + rect.h && rect.y <= area.y + area.h;
}

/**
 * Whether `area` holds the whole of `rect`, edges included.
 */
export function holds(area: AreaRect, rect: AreaRect): boolean {
  return rect.x >= area.x && rect.y >= area.y && rect.x + rect.w <= area.x + area.w &&
    rect.y + rect.h <= area.y + area.h;
}

/**
 * The share of `rect`'s box that lies inside `area`, from 0 to 1. A box with no area counts as
 * inside whole when `area` holds it, else not at all.
 */
export function coveredShare(area: AreaRect, rect: AreaRect): number {
  const size = rect.w * rect.h;
  if (!(size > 0)) return holds(area, rect) ? 1 : 0;
  const width = Math.min(area.x + area.w, rect.x + rect.w) - Math.max(area.x, rect.x);
  const height = Math.min(area.y + area.h, rect.y + rect.h) - Math.max(area.y, rect.y);
  if (width <= 0 || height <= 0) return 0;
  return Math.min(1, (width * height) / size);
}

/**
 * Whether a rectangle takes a block of marquee rule `rule` and box `rect` in `mode`. A rectangle
 * of no area takes nothing, as a click without a drag selects nothing; one that cannot be
 * measured takes nothing either.
 */
export function areaTakes(
  mode: AreaMode,
  rule: MarqueeRule,
  area: AreaRect,
  rect: AreaRect,
): boolean {
  if (!isMeasurable(area) || !isMeasurable(rect)) return false;
  if (area.w === 0 && area.h === 0) return false;
  if (turns(rect.rotation)) return turnedTakes(mode, rule, area, rect, rect.rotation);
  // A rounding hair short of exactly 90 percent still counts as 90.
  if (mode === "precise") return coveredShare(area, rect) >= PRECISE_SHARE - 1e-9;
  return rule === "contain" ? holds(area, rect) : touches(area, rect);
}

/**
 * `areaTakes` for a block turned `degrees`, by its four turned corners: touching the outline, holding
 * all four corners, or holding 90 percent of the turned box.
 */
function turnedTakes(
  mode: AreaMode,
  rule: MarqueeRule,
  area: AreaRect,
  rect: AreaRect,
  degrees: number,
): boolean {
  const corners = turnedCorners(rect, degrees);
  if (mode === "precise") {
    const size = rect.w * rect.h;
    if (!(size > 0)) return polygonInArea(corners, area);
    return polygonArea(clipToArea(corners, area)) / size >= PRECISE_SHARE - 1e-9;
  }
  return rule === "contain" ? polygonInArea(corners, area) : polygonTouches(corners, area);
}
