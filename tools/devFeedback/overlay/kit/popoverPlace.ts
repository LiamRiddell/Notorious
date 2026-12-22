/**
 * @module
 * Where the floating thread goes beside its pin and where its caret points (ADR-0618). Pure, so the
 * placement is tested without a page; the overlay calls it after every pin pass.
 */
import { placePopover, type Rectangle } from "../placement.ts";
import type { PopoverState } from "./overlayView.tsx";

/**
 * The floating thread's width in pixels, and the height it is placed for (it scrolls inside beyond
 * it).
 */
export const POPOVER_SIZE = { width: 380, height: 460 } as const;

/**
 * The caret's least distance from the card's corner, so it stays inside the rounded edge.
 */
export const CARET_MINIMUM = 16;

/**
 * The state of the floating thread of `id`, placed beside `anchor` (the pin) in `window`. `members`
 * are the threads sharing that pin, newest first, or null when the pin stands alone. `members`
 * are the threads sharing that pin, newest first, or null when the pin stands alone.
 */
export function popoverStateFor(
  id: string,
  anchor: Rectangle,
  window: { readonly width: number; readonly height: number },
  missing: boolean,
  members: readonly string[] | null = null,
): PopoverState {
  const placed = placePopover(anchor, POPOVER_SIZE, window);
  // The caret points at the pin's middle, kept inside the card's rounded corners.
  const along = placed.side === "end" || placed.side === "start"
    ? anchor.y + anchor.height / 2 - placed.top
    : anchor.x + anchor.width / 2 - placed.left;
  return {
    id,
    left: placed.left,
    top: placed.top,
    side: placed.side,
    caret: Math.max(CARET_MINIMUM, Math.round(Number.isFinite(along) ? along : 0)),
    missing,
    members,
  };
}
