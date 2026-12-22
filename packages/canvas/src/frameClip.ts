/**
 * @module
 * Frames clipping what they hold at their edges (#134, ADR-0097): the rectangle arithmetic the
 * scene, the far squares and the card layer share. A block inside a clipping frame is drawn,
 * hit and marqueed only where it lies inside every clipping frame around it; a block wholly
 * inside them needs no clip, and one wholly outside is not drawn at all.
 */
import { turnedCorners, turnPoint, turns } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";

/**
 * The rectangle a block wholly clipped away keeps: no room at all.
 */
export const NO_ROOM: Rect = Object.freeze({ x: 0, y: 0, w: 0, h: 0 });

/**
 * The part two rectangles share, or null when they share no area (touching edges share none).
 */
export function intersection(one: Rect, other: Rect): Rect | null {
  const left = Math.max(one.x, other.x);
  const top = Math.max(one.y, other.y);
  const right = Math.min(one.x + one.w, other.x + other.w);
  const bottom = Math.min(one.y + one.h, other.y + other.h);
  if (!(right > left && bottom > top)) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Whether `outer` holds all of `inner`, edges included.
 */
export function encloses(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h;
}

/**
 * Whether a clip leaves anything to draw.
 */
export function showsAny(clip: Rect | null): boolean {
  return clip === null || (clip.w > 0 && clip.h > 0);
}

/**
 * Whether two clips are the same, both absent included.
 */
export function sameClip(one: Rect | undefined, other: Rect | undefined): boolean {
  if (one === undefined || other === undefined) return one === other;
  return one.x === other.x && one.y === other.y && one.w === other.w && one.h === other.h;
}

/**
 * The CSS `clip-path` that shows only `clip` of an element drawn over `rect`, both in board
 * units with the element's own units the board's (the card layer scales the whole layer), or
 * undefined when nothing is cut off.
 */
export function clipPathOf(
  rect: Rect,
  clip: Rect | undefined,
  degrees?: number,
): string | undefined {
  if (clip === undefined) return undefined;
  if (turns(degrees)) return turnedClipPath(rect, clip, degrees);
  const top = Math.max(0, clip.y - rect.y);
  const left = Math.max(0, clip.x - rect.x);
  const right = Math.max(0, rect.x + rect.w - (clip.x + clip.w));
  const bottom = Math.max(0, rect.y + rect.h - (clip.y + clip.h));
  if (![top, left, right, bottom].every(Number.isFinite)) return "inset(50%)";
  if (top === 0 && left === 0 && right === 0 && bottom === 0) return undefined;
  return `inset(${top}px ${right}px ${bottom}px ${left}px)`;
}

/**
 * The `clip-path` of a card turned `degrees` about its middle (ADR-0104): the upright clip's
 * corners turned back into the card's own frame, as a polygon, since the element turns with its
 * clip.
 */
function turnedClipPath(rect: Rect, clip: Rect, degrees: number): string {
  const middle = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const corners = turnedCorners(clip, 0).map((corner) => turnPoint(corner, middle, -degrees));
  const local = corners.map((corner) => ({ x: corner.x - rect.x, y: corner.y - rect.y }));
  if (!local.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) {
    return "inset(50%)";
  }
  return `polygon(${local.map((point) => `${point.x}px ${point.y}px`).join(", ")})`;
}
