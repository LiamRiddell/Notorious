/**
 * @module
 * Where a quick-created block goes (#79): beside its source block on one side, a gap of
 * QUICK_GAP board units between them, as the reference whiteboard and a design tool place the copy
 * a connection dot's click makes. A spot another block takes moves the copy further out by its own
 * size and the gap, at most QUICK_STEPS times; when every spot is taken, the last one is used
 * anyway. Pure, so the command that agents run, the app's ghost preview and the story harness place
 * it the same way.
 *
 * The next sticky Tab makes while a sticky is edited (#205) is placed the same way, closer and
 * further: NEXT_STICKY_GAP from it, to the right top-aligned or below left-aligned, and up to
 * NEXT_STICKY_STEPS spots out.
 *
 * ```mermaid
 * flowchart LR
 *   SOURCE["Source block and side"] --> SPOT["One gap away"]
 *   SPOT -->|"taken"| NEXT["Further by size and gap"]
 *   NEXT -->|"up to 10 times"| SPOT
 *   SPOT -->|"free"| PLACE["The new block's box"]
 * ```
 */
import type { ConnectorSide } from "@notorious/protocol";

/**
 * The gap between a block and its quick-created copy, in board units.
 */
export const QUICK_GAP = 80;

/**
 * How many spots a quick create tries in a direction before it takes the last.
 */
export const QUICK_STEPS = 10;

/**
 * The gap between a sticky and the next one Tab makes beside it (#205), in board units.
 */
export const NEXT_STICKY_GAP = 20;

/**
 * How many spots the next sticky tries before it takes the last (#205).
 */
export const NEXT_STICKY_STEPS = 50;

/**
 * Where the next sticky goes from the one edited (#205): to its right, as the reference
 * whiteboard's Tab places it, or below it.
 */
export const NEXT_STICKY_DIRECTIONS = Object.freeze(["right", "below"] as const);

/**
 * One way the next sticky goes.
 */
export type NextStickyDirection = (typeof NEXT_STICKY_DIRECTIONS)[number];

/**
 * A box on the board, in board units.
 */
export interface QuickRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The side of a box facing back towards `side`: the copy's end of the connector.
 */
export function facingBack(side: ConnectorSide): ConnectorSide {
  switch (side) {
    case "top":
      return "bottom";
    case "bottom":
      return "top";
    case "left":
      return "right";
    case "right":
      return "left";
  }
}

/**
 * Where a copy of `source` goes on its `side`: the first of `steps` spots, each further out by
 * the source's size and `gap`, that `taken` says is free; the last when none is.
 */
export function quickCreatePlace(
  source: QuickRect,
  side: ConnectorSide,
  taken: (rect: QuickRect) => boolean,
  gap: number = QUICK_GAP,
  steps: number = QUICK_STEPS,
): QuickRect {
  const across = side === "left" || side === "right";
  const sign = side === "right" || side === "bottom" ? 1 : -1;
  const step = (across ? source.w : source.h) + gap;
  // Only the box is read and answered, whatever else the source holds.
  const { x, y, w, h } = source;
  let spot: QuickRect = { x, y, w, h };
  for (let at = 1; at <= steps; at++) {
    const offset = sign * step * at;
    spot = across ? { x: x + offset, y, w, h } : { x, y: y + offset, w, h };
    if (!taken(spot)) return spot;
  }
  return spot;
}

/**
 * Where the next sticky from `source` goes (#205): NEXT_STICKY_GAP to its right, top-aligned, or
 * below it, left-aligned; further out by its size and the gap past every spot `taken` says is
 * taken, at most NEXT_STICKY_STEPS times, and the last spot when every one is.
 */
export function nextStickyPlace(
  source: QuickRect,
  direction: NextStickyDirection,
  taken: (rect: QuickRect) => boolean,
): QuickRect {
  const side = direction === "right" ? "right" : "bottom";
  return quickCreatePlace(source, side, taken, NEXT_STICKY_GAP, NEXT_STICKY_STEPS);
}
