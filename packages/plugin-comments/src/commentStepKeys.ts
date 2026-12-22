/**
 * @module
 * Alt+PageDown and Alt+PageUp inside a comment card's reply box (#1907): the keys step to the next
 * and previous thread on the board (`app.comment.next`, `app.comment.previous`), where the keyboard
 * lands in a card's reply box as it opens, so the second press is made from there. The keys are
 * bound for the board alone in the registry, never for a text field (a chat box, a sticky's
 * editor, a rename field or the search box type, and Alt+PageDown there is theirs); this module
 * decides, from the press alone, whether a press inside a thread card's reply box is a step.
 * Anything but exactly Alt and one of the two keys is not, nor is a press while an input method
 * composes or the mention list is open (its own keys), and a key held down steps once.
 */
import type { StepDirection } from "./commentStepping.ts";

/**
 * What a card's box needs to know of a key press.
 */
export interface StepPress {
  readonly key?: string;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  readonly repeat?: boolean;
  readonly isComposing?: boolean;
}

/**
 * What a press in a card's box does: the way it steps and whether it steps now (a held key's
 * repeats are swallowed, so one press is one step), or null when the press is not a step.
 */
export type CardStep = { readonly direction: StepDirection; readonly run: boolean } | null;

/**
 * Whether a press in a thread card's reply box is a step, and which way.
 */
export function cardStepOf(press: StepPress, listboxOpen: boolean): CardStep {
  if (listboxOpen || press.isComposing === true) return null;
  if (press.altKey !== true) return null;
  if (press.ctrlKey === true || press.metaKey === true || press.shiftKey === true) return null;
  if (press.key !== "PageDown" && press.key !== "PageUp") return null;
  return { direction: press.key === "PageDown" ? 1 : -1, run: press.repeat !== true };
}
