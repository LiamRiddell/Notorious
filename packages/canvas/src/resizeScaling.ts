/**
 * @module
 * How a resize scales what it holds (ADR-0086): a type size scaled with a corner, a block that
 * keeps its proportions inside a group being scaled, and a box scaled about a corner or its center.
 * Pure arithmetic, used by the scene's input (`resizeInput.ts`) and tested apart from it.
 */
import type { Size } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";
import type { Handle } from "./selectionGeometry.ts";
import type { TypeScale } from "./inputHost.ts";

/**
 * A type size scaled by `factor`, rounded to a tenth and held to its smallest and largest, as
 * the board scales it (`scaledFontSize` in the model).
 */
export function scaledTypeSize(scaling: TypeScale, factor: number): number {
  const scaled = Math.round(scaling.size * factor * 10) / 10;
  if (!Number.isFinite(scaled)) return scaling.size;
  return Math.min(scaling.largest, Math.max(scaling.smallest, scaled));
}

/**
 * A block that keeps its proportions, scaled in a group (ADR-0086): placed where the group's
 * scale puts it, its size its own times one factor on both axes, the smaller of the group's two,
 * and never below its smallest size, so it never distorts.
 */
export function keptRatio(
  placed: Rect,
  origin: Rect,
  from: Rect,
  to: Rect,
  minimum: Size,
): Rect {
  if (!(origin.w > 0 && origin.h > 0 && from.w > 0 && from.h > 0)) return placed;
  const floor = Math.max(minimum.w / origin.w, minimum.h / origin.h, 0);
  const factor = Math.max(Math.min(to.w / from.w, to.h / from.h), floor);
  if (!Number.isFinite(factor) || factor <= 0) return placed;
  const w = Math.round(origin.w * factor);
  const h = Math.round(origin.h * factor);
  // A size too large to measure leaves the block where the group's scale put it.
  if (!Number.isFinite(w) || !Number.isFinite(h)) return placed;
  return { x: placed.x, y: placed.y, w: Math.max(w, minimum.w), h: Math.max(h, minimum.h) };
}

/**
 * `box` scaled by `factor`, keeping the corner opposite `handle` where it is, or its center
 * with `fromCenter`.
 */
export function scaleBox(box: Rect, factor: number, handle: Handle, fromCenter: boolean): Rect {
  const w = box.w * factor;
  const h = box.h * factor;
  const along = (start: number, size: number, scaled: number, far: boolean) =>
    fromCenter ? start + (size - scaled) / 2 : far ? start + size - scaled : start;
  return {
    x: along(box.x, box.w, w, handle.includes("w")),
    y: along(box.y, box.h, h, handle.startsWith("n")),
    w,
    h,
  };
}
