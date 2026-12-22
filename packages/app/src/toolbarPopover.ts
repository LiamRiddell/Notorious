/**
 * @module
 * Where a context toolbar popup goes (#70): hung from the cell that opened it, left-aligned with
 * it, 8 pixels below the bar, or 8 above it when the bar sits below the selection (so it opens
 * over the selection, as the reference whiteboard's do); flipped to the other side when the chosen
 * one is too short and the other has more room; kept 16 pixels inside the canvas's safe area, clear
 * of the chrome along its edges; and no taller than the room on its side, so a long menu scrolls. A
 * popup that names a least height (the style popover keeps two rows of colors, #1320) and finds
 * neither side that tall is slid over the bar, from the side it took, just far enough to be that
 * tall, never out of the safe area. The kit's ContextToolbar hangs its popup under the bar at the
 * cell's start; the bar's popup scope moves it from there to here (contextToolbar.tsx). Everything
 * is in canvas pixels.
 *
 * ```mermaid
 * flowchart LR
 *   SIDE{"Bar below the selection?"} -->|"yes"| ABOVE["Above the bar"]
 *   SIDE -->|"no"| BELOW["Below the bar"]
 *   ABOVE & BELOW --> FITS{"Fits?"}
 *   FITS -->|"no, and the other side has more room"| FLIP["The other side"]
 *   FITS & FLIP --> LEAST{"Room for its least height?"}
 *   LEAST -->|"no"| SLIDE["Slid over the bar, as far as the least height needs"]
 *   LEAST & SLIDE --> CLAMP["Left at the cell, clamped 16 inside the safe area"]
 * ```
 */
import type { Rect } from "@notorious/canvas";
import type { ToolbarSide } from "./toolbarPlacement.ts";

/**
 * The gap between the bar and its popup, in pixels.
 */
export const POPOVER_GAP = 8;

/**
 * How far inside the safe area a popup stays, in pixels.
 */
export const POPOVER_GUTTER = 16;

/**
 * Where a popup goes: its top left corner, the side of the bar it hangs on, and the height it
 * may take before it scrolls.
 */
export interface PopoverPlacement {
  readonly x: number;
  readonly y: number;
  readonly side: "above" | "below";
  readonly maxHeight: number;
}

/**
 * A popup's measured size: its width and height as drawn with no height held, and the least
 * height it can be held to before its content is cut, when it names one (its scrollers give up
 * the rest); a popup with none may be held to any height, and scrolls.
 */
export interface PopoverSize {
  readonly width: number;
  readonly height: number;
  readonly least?: number | undefined;
}

/**
 * Whether every side of a rectangle is a number.
 */
function finiteRect(rect: Rect): boolean {
  return [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) && rect.w >= 0 && rect.h >= 0;
}

/**
 * The least height a popup asks for, no more than its own height: 0 when it names none, or one
 * that is not a positive number.
 */
function leastHeight(size: PopoverSize): number {
  const least = size.least;
  if (least === undefined || Number.isNaN(least) || least <= 0) return 0;
  return Math.min(size.height, least);
}

/**
 * Where a popup `size` opened from `cell` on a bar at `bar` goes inside `safe`, the bar sitting
 * on `side` of the selection; null when any of them is not a measured rectangle, which leaves the
 * popup where the kit hung it.
 */
export function placePopover(
  cell: Rect,
  bar: Rect,
  size: PopoverSize,
  safe: Rect,
  side: ToolbarSide | null,
): PopoverPlacement | null {
  const popup = { x: 0, y: 0, w: size.width, h: size.height };
  if (![cell, bar, popup, safe].every(finiteRect)) return null;
  const top = safe.y + POPOVER_GUTTER;
  const bottom = safe.y + safe.h - POPOVER_GUTTER;
  const room = {
    below: Math.max(0, bottom - (bar.y + bar.h + POPOVER_GAP)),
    above: Math.max(0, bar.y - POPOVER_GAP - top),
  };
  // Over the selection: below a bar above it (or pinned over it), above a bar below it.
  const wanted = side === "below" ? "above" : "below";
  const other = wanted === "below" ? "above" : "below";
  const chosen = size.height <= room[wanted] || room[wanted] >= room[other] ? wanted : other;
  const least = leastHeight(size);
  const x = popoverLeft(cell, size, safe);
  // Short of its least height on the roomier side: slid over the bar from that side (#1320).
  if (room[chosen] < least) return { x, ...slidOverBar(chosen, least, top, bottom), side: chosen };
  const maxHeight = room[chosen];
  const height = Math.min(size.height, maxHeight);
  const y = chosen === "below" ? bar.y + bar.h + POPOVER_GAP : bar.y - POPOVER_GAP - height;
  return { x, y, side: chosen, maxHeight };
}

/**
 * A popup held to its least height `tall` (or the safe area's whole height from `top` to
 * `bottom` when that is less): its bottom at the safe area's bottom when it hangs below the bar,
 * its top at the safe area's top when it hangs above, so it covers the least of the bar.
 */
function slidOverBar(
  side: "above" | "below",
  tall: number,
  top: number,
  bottom: number,
): { readonly y: number; readonly maxHeight: number } {
  const height = Math.min(tall, Math.max(0, bottom - top));
  return { y: side === "below" ? bottom - height : top, maxHeight: height };
}

/**
 * A popup's left edge: at its cell, slid back inside the safe area; wider than it, at its left.
 */
function popoverLeft(cell: Rect, size: PopoverSize, safe: Rect): number {
  const left = safe.x + POPOVER_GUTTER;
  const right = safe.x + safe.w - POPOVER_GUTTER - size.width;
  return right < left ? left : Math.min(Math.max(cell.x, left), right);
}
