/**
 * @module
 * What a frame takes in and lets go when it is drawn, resized or moved (#110), as one rule for the
 * app and the story harness. A card joins the frame when its middle lies inside the frame's new
 * box and it sits on the board or in a frame around this one, so the innermost frame always keeps
 * what it holds; a card the frame held whose middle is now outside goes to the frame's own frame,
 * or the board. Cards that move in the same gesture are left to the move's own rule. A card locked
 * in place, or held by someone else, keeps its frame and is named, so the rest goes through as one
 * change rather than the whole change being refused.
 *
 * ```mermaid
 * flowchart LR
 *   GESTURE["Frame drawn, resized or moved"] --> BOX["Its new box"]
 *   BOX -->|"middle inside, frame around or none"| JOIN["reparent into the frame"]
 *   BOX -->|"its card's middle outside"| LEAVE["reparent to the frame's frame"]
 *   JOIN --> SKIP{"Locked or held?"}
 *   LEAVE --> SKIP
 *   SKIP -->|"yes"| SAY["Left out, named"]
 * ```
 */
import { centerOf, containsPoint } from "@notorious/common";
import type { Rect, SceneBlock } from "@notorious/canvas";
import { blockDefinition, hidesContents } from "@notorious/model/blocks";
import { type BlockLookup, lookupOf } from "./blockLookup.ts";
import type { CommandCall } from "./edits.ts";

/**
 * Who else holds a block, read when the frame's cards are worked out.
 */
export type HeldBy = (id: string) => string | undefined;

/**
 * The reparents a frame's new box makes, and what was left out: the first person or agent
 * holding a card it would have changed, and whether a card locked in place stayed.
 */
export interface FrameCapture {
  readonly calls: readonly CommandCall[];
  readonly heldBy: string | null;
  readonly lockedStayed: boolean;
}

/**
 * A frame as a capture reads it: its id, its kind and the frame it is in.
 */
export interface CapturingFrame {
  readonly id: string;
  readonly kind: string;
  readonly parent: string | null;
  /**
   * Whether the frame hides its contents (#128): it then takes in and lets go of nothing, so no
   * card vanishes under its cover or comes out of it unseen.
   */
  readonly contentHidden?: boolean;
  /**
   * Whether the frame is collapsed (#3511): it hides its contents the same way.
   */
  readonly collapsed?: boolean;
}

/**
 * Nothing taken in or let go.
 */
const NO_CAPTURE: FrameCapture = Object.freeze({
  calls: Object.freeze([]),
  heldBy: null,
  lockedStayed: false,
});

/**
 * The frames around `frame`, from its own frame outward, read from the blocks' parents; a loop is
 * walked once.
 */
function framesAround(
  frame: CapturingFrame,
  blockOf: (id: string) => SceneBlock | undefined,
): Set<string> {
  const around = new Set<string>();
  for (let at = frame.parent; at !== null && !around.has(at);) {
    around.add(at);
    at = blockOf(at)?.parent ?? null;
  }
  return around;
}

/**
 * What frame `frame` takes in and lets go now that its box is `rect`: the cards whose middle
 * lies inside and whose frame is around it (or none) join it, and the cards it held whose middle
 * is outside go to its own frame. Cards in `moving` are left as the gesture moves them.
 */
export function frameCapture(
  frame: CapturingFrame,
  rect: Rect,
  blocks: readonly SceneBlock[],
  moving: ReadonlySet<string>,
  heldBy: HeldBy,
): FrameCapture {
  return frameCaptureIn(frame, rect, lookupOf(blocks), moving, heldBy);
}

/**
 * `frameCapture` over a lookup of the board's blocks (#1109): only the cards meeting the new box
 * (the ones whose middle may lie inside) and the frame's own children (the ones that may leave)
 * are read, however many blocks the board has.
 */
export function frameCaptureIn(
  frame: CapturingFrame,
  rect: Rect,
  lookup: BlockLookup,
  moving: ReadonlySet<string>,
  heldBy: HeldBy,
): FrameCapture {
  if (blockDefinition(frame.kind)?.canContain !== true) return NO_CAPTURE;
  if (hidesContents(frame)) return NO_CAPTURE;
  if (![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return NO_CAPTURE;
  const around = framesAround(frame, (id) => lookup.block(id));
  // The cards that may join (their middle is in the box, so their box meets it) and the frame's
  // own children, which may leave.
  const candidates = new Map<string, SceneBlock>();
  for (const block of lookup.meeting(rect)) candidates.set(block.id, block);
  for (const id of lookup.held(frame.id)) {
    const block = lookup.block(id);
    if (block !== undefined && block.parent === frame.id) candidates.set(id, block);
  }
  const calls: CommandCall[] = [];
  let holder: string | null = null;
  let lockedStayed = false;
  const place = lookup.place;
  const ordered = place === undefined
    ? [...candidates.values()]
    : [...candidates.values()].sort((one, other) => place(one.id) - place(other.id));
  for (const block of ordered) {
    if (block.id === frame.id || moving.has(block.id)) continue;
    if (blockDefinition(block.kind)?.layer !== "card") continue;
    const middle = containsPoint(rect, centerOf(block));
    const joins = middle && block.parent !== frame.id &&
      (block.parent === null || around.has(block.parent));
    const leaves = !middle && block.parent === frame.id;
    if (!joins && !leaves) continue;
    // A card someone holds or locked in place keeps its frame, and the rest still goes through.
    const held = heldBy(block.id);
    if (held !== undefined) {
      holder ??= held;
      continue;
    }
    if (block.locked) {
      lockedStayed = true;
      continue;
    }
    const parent = joins ? frame.id : frame.parent;
    calls.push({ command: "board.block.reparent", input: { id: block.id, parent } });
  }
  return { calls, heldBy: holder, lockedStayed };
}

/**
 * Joins what several captures made into one: every call, the first holder named, and whether any
 * left a locked card.
 */
export function joinedCaptures(captures: readonly FrameCapture[]): FrameCapture {
  return {
    calls: captures.flatMap((capture) => capture.calls),
    heldBy: captures.find((capture) => capture.heldBy !== null)?.heldBy ?? null,
    lockedStayed: captures.some((capture) => capture.lockedStayed),
  };
}

/**
 * What the status line says when cards were left out of a frame because someone holds them.
 */
export function heldOutMessage(holder: string): string {
  return `Held by ${holder}, so left out of the frame`;
}
