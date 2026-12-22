/**
 * @module
 * A short window never scrolls the rail (design specification 4.3.2, fiveStars 02): when the
 * column does not fit the board's height, the lowest tools fold into More tools, the panel the
 * "+" opens, in order from the bottom, and come back one by one as room returns. Select and Hand
 * and More blocks never fold, and Undo and Redo always stay. The column keeps the height of the
 * board island (the breadcrumb card) above the rail, so Select is never under it. The rail measures
 * how much its tools island overflows and how much room is left under it after every draw and on
 * a resize, and asks
 * `nextFold` how many tools to fold; the glide (railGlide.ts) moves the column to its new place.
 */
import { type RefObject, useLayoutEffect, useState } from "react";
import { MORE_PLACE, type RailSlot, SELECT_SLOT } from "./toolSlots.ts";

/**
 * How far apart two rail buttons are when the rail cannot be measured: `island-control` 40 and a
 * `space-1` gap, the reference whiteboard's 44.
 */
export const FALLBACK_PITCH = 44;

/**
 * How many tools to fold next: more when the tools island overflows (`overflow` pixels hidden),
 * fewer when `room` pixels are free under the rail, never more than `foldable` or fewer than none.
 * Readings that are not numbers change nothing.
 */
export function nextFold(
  folded: number,
  reading: { readonly overflow: number; readonly room: number; readonly pitch: number },
  foldable: number,
): number {
  const { overflow, room, pitch } = reading;
  const whole = (value: number) => Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const most = whole(foldable);
  const now = Math.min(whole(folded), most);
  if (![overflow, room, pitch].every(Number.isFinite) || pitch <= 0) return now;
  // Half a pixel either way is rounding, not a tool's worth.
  if (overflow > 0.5) return Math.min(most, now + Math.ceil(overflow / pitch));
  if (now > 0 && room >= pitch) return now - Math.min(now, Math.floor(room / pitch));
  return now;
}

/**
 * Whether a slot can fold: every slot but Select and Hand and More blocks.
 */
function foldable(slot: RailSlot): boolean {
  return slot !== SELECT_SLOT && slot.id !== SELECT_SLOT.id && slot.place !== MORE_PLACE;
}

/**
 * The slots with the lowest `folded` foldable ones taken off, the rest in their order.
 */
export function foldedSlots(slots: readonly RailSlot[], folded: number): RailSlot[] {
  const candidates = slots.filter(foldable);
  const count = Math.min(
    Math.max(0, Math.floor(Number.isFinite(folded) ? folded : 0)),
    candidates.length,
  );
  const gone = new Set(candidates.slice(candidates.length - count));
  return slots.filter((slot) => !gone.has(slot));
}

/**
 * How many of `slots` can fold.
 */
export function foldableCount(slots: readonly RailSlot[]): number {
  return slots.filter(foldable).length;
}

/**
 * The room a rail can still grow into: the column's height less the rail's and less `clearance`,
 * the least the column keeps above the rail for the board island (never below none). A reading
 * that is not a number gives NaN, which `nextFold` takes as no change.
 */
export function freeRoom(columnHeight: number, railHeight: number, clearance: number): number {
  const kept = Number.isFinite(clearance) ? Math.max(0, clearance) : 0;
  return columnHeight - railHeight - kept;
}

/**
 * The least height the column keeps above the rail, read from its clearance spacer, or 0 where
 * there is none or its style is not in pixels.
 */
function readClearance(column: HTMLElement): number {
  const spacer = column.querySelector<HTMLElement>("[data-rail-clearance]");
  const least = spacer === null
    ? Number.NaN
    : Number.parseFloat(getComputedStyle(spacer).minHeight);
  return Number.isFinite(least) ? least : 0;
}

/**
 * The tools island's overflow, the room left in `column` under `rail`, and the pitch between two
 * buttons, read from the page.
 */
function readRail(column: HTMLElement, rail: HTMLElement) {
  const island = rail.querySelector<HTMLElement>(".nui-tool-rail__tools");
  const buttons = island?.querySelectorAll<HTMLElement>("button[data-tool]") ?? [];
  const [first, second] = [...buttons];
  const pitch = first !== undefined && second !== undefined
    ? second.getBoundingClientRect().top - first.getBoundingClientRect().top
    : FALLBACK_PITCH;
  return {
    overflow: island === null || island === undefined
      ? 0
      : island.scrollHeight - island.clientHeight,
    room: freeRoom(column.clientHeight, rail.getBoundingClientRect().height, readClearance(column)),
    pitch: pitch > 0 ? pitch : FALLBACK_PITCH,
  };
}

/**
 * How many tools the rail folds now, measured after every draw and on a resize of the window.
 */
export function useRailFold(
  column: RefObject<HTMLElement | null>,
  rail: RefObject<HTMLElement | null>,
  slots: readonly RailSlot[],
): number {
  const [folded, setFolded] = useState(0);
  const most = foldableCount(slots);
  useLayoutEffect(() => {
    const measure = () => {
      const outer = column.current;
      const inner = rail.current;
      if (outer === null || inner === null) return;
      setFolded((now) => nextFold(now, readRail(outer, inner), most));
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  });
  return Math.min(folded, most);
}
