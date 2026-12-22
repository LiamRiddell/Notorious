/**
 * @module
 * Where the floating thread sits beside its pin, what state a pin shows, and how an element is
 * found again after a reload. All of it is pure, so it is tested without a page.
 */
import type { FeedbackView } from "../schema.ts";

/**
 * A rectangle in window pixels.
 */
export interface Rectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where the popover goes: its top-left corner and which side of the anchor it took.
 */
export interface Placement {
  readonly left: number;
  readonly top: number;
  readonly side: "end" | "start" | "below" | "above" | "inside";
}

/**
 * The gap between the anchor and the popover, in pixels.
 */
export const POPOVER_GAP = 8;

/**
 * How many characters of an element's words are compared, the length a capture keeps.
 */
export const WORDS_COMPARED = 200;

/**
 * The margin kept from the window's edge, in pixels.
 */
export const POPOVER_MARGIN = 8;

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * Places a popover of `size` beside `anchor` inside `viewport`: at the end side when it fits, else
 * the start side, else below, else above, else clamped inside the window. The result never leaves
 * the window, whatever the numbers are; a size or an anchor that is not finite is treated as zero.
 */
export function placePopover(
  anchor: Rectangle,
  size: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
): Placement {
  // Numbers that are not finite become zero, so no input can make the result not a number.
  const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
  const box = {
    x: finite(anchor.x),
    y: finite(anchor.y),
    width: Math.max(0, finite(anchor.width)),
    height: Math.max(0, finite(anchor.height)),
  };
  const width = Math.max(0, finite(size.width));
  const height = Math.max(0, finite(size.height));
  const top = clamp(box.y, POPOVER_MARGIN, viewport.height - height - POPOVER_MARGIN);
  const left = clamp(box.x, POPOVER_MARGIN, viewport.width - width - POPOVER_MARGIN);
  const endLeft = box.x + box.width + POPOVER_GAP;
  if (endLeft >= POPOVER_MARGIN && endLeft + width <= viewport.width - POPOVER_MARGIN) {
    return { left: endLeft, top, side: "end" };
  }
  const startLeft = box.x - POPOVER_GAP - width;
  if (startLeft >= POPOVER_MARGIN && startLeft + width <= viewport.width - POPOVER_MARGIN) {
    return { left: startLeft, top, side: "start" };
  }
  const below = box.y + box.height + POPOVER_GAP;
  if (below >= POPOVER_MARGIN && below + height <= viewport.height - POPOVER_MARGIN) {
    return { left, top: below, side: "below" };
  }
  const above = box.y - POPOVER_GAP - height;
  if (above >= POPOVER_MARGIN && above + height <= viewport.height - POPOVER_MARGIN) {
    return { left, top: above, side: "above" };
  }
  return { left, top, side: "inside" };
}

/**
 * What a pin shows: working while the agent is on it, waiting while it needs the person, ready
 * when a fix is in, closed when set aside, open otherwise.
 */
export type PinState = "open" | "working" | "waiting" | "ready" | "closed";

/**
 * The state of a pin from its item's status; `waiting` is true when only the person can go on.
 */
export function pinState(status: FeedbackView["status"], waiting: boolean): PinState {
  if (status === "claimed") return waiting ? "waiting" : "working";
  if (status === "fixed") return "ready";
  if (status === "dismissed") return "closed";
  return "open";
}

/**
 * True when two pieces of words are the same once case and white space are ignored. An empty side
 * never matches, so an element with no words cannot be taken for another.
 */
export function sameWords(first: string, second: string): boolean {
  // Both sides are cut at the same length, because a stored name or snippet is cut at capture.
  const fold = (text: string): string =>
    text.replace(/\s+/g, " ").trim().toLowerCase().slice(0, WORDS_COMPARED).trimEnd();
  const left = fold(first);
  return left !== "" && left === fold(second);
}

/**
 * Picks, from candidates of the same tag, the one whose words are the wanted ones; null when none
 * or more than one matches, because a guess between two would pin the comment to the wrong element.
 */
export function pickByWords<Candidate extends { readonly words: string }>(
  candidates: readonly Candidate[],
  wanted: string,
): Candidate | null {
  const found = candidates.filter((candidate) => sameWords(candidate.words, wanted));
  return found.length === 1 ? (found[0] ?? null) : null;
}
