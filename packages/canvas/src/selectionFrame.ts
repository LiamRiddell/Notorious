/**
 * @module
 * The selection's part of the overlay's frame, worked out
 * from the scene's answers alone (ADR-0418): the lines, box and handles (`selectionShapes`), the
 * box set outside its blocks when any member's line is, the lines muted when every block is
 * locked in place. Kept out of
 * `scene.ts` so the scene stays within its size.
 */
import type { Rect } from "./camera.ts";
import { type OverlayFrame } from "./overlay/overlayTypes.ts";
import { selectionShapes } from "./overlay/overlayShapes.ts";
import type { Decorations } from "./inputDecorations.ts";
import { peerColor, type SceneTheme } from "./sceneTheme.ts";
import type { HandlePoint } from "./selectionGeometry.ts";
import type { SelectionSummary } from "./selectionSummary.ts";

/**
 * What the scene answers for the selection's part of a frame beyond its summary.
 */
export interface SelectionPartInput {
  readonly gesture: Decorations["gesture"];
  /**
   * Whether handles may show: the select tool, no edit open, and a block free to move (#136).
   */
  readonly handlesAllowed: boolean;
  readonly view: Rect;
  readonly handlesOf: (bounds: Rect) => readonly HandlePoint[];
}

/**
 * The selection's lines, box and handles for one frame, with the box outside its blocks when any
 * member's line is, and the lines muted when every selected block is locked in place.
 */
export function selectionPart(
  facts: SelectionSummary,
  input: SelectionPartInput,
): Pick<OverlayFrame, "outlines" | "box" | "handles" | "boxOutset" | "locked"> {
  return {
    ...selectionShapes({
      selected: facts.rects,
      bounds: facts.bounds,
      gesture: input.gesture,
      handlesAllowed: input.handlesAllowed,
      view: input.view,
      handlesOf: input.handlesOf,
    }),
    boxOutset: facts.outset,
    locked: !facts.anyFree,
  };
}

/**
 * Whether an agent other than the person on `session` holds a block now: its write is under way,
 * so its outlines breathe (#1809).
 */
export function agentWorks(
  locks: readonly { readonly holder: { readonly session: string; readonly kind?: string } }[],
  session: string,
): boolean {
  return locks.some((lock) => lock.holder.kind === "agent" && lock.holder.session !== session);
}

/**
 * The color a holder's marks are drawn in (#1809): every agent's in `assistant`, told apart by
 * name, never a session's color; a person's in their session's color.
 */
export function holderColor(theme: SceneTheme, session: string, agent: boolean): number {
  return agent ? theme.assistant ?? theme.selection : peerColor(theme, session);
}

/**
 * An agent's outline's opacity at time `now` while it works (#1809): 1, down to 0.5 halfway
 * through `period` milliseconds, and back, on a cosine so it never jumps. A period that is not a
 * number above 0 is steady at 1.
 */
export function agentBreath(now: number, period: number): number {
  if (!(period > 0) || !Number.isFinite(period) || !Number.isFinite(now)) return 1;
  const phase = (((now % period) + period) % period) / period;
  return 0.75 + 0.25 * Math.cos(phase * Math.PI * 2);
}
