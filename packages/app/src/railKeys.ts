/**
 * @module
 * What the tool rail's own keys do with the keyboard on one of its buttons (fiveStars 09): Right
 * opens a slot's flyout, Escape closes the open flyout first and leaves the keyboard on its slot,
 * and Escape with nothing open, or B, gives the keyboard to the board. The rail (toolRail.tsx)
 * reads the press and the page; this decides, so a test can check every case without a page.
 */
import type { RailSlot } from "./toolSlots.ts";

/**
 * A key pressed with the keyboard on one of the rail's buttons, as the rail's own keys read it.
 */
export interface RailKey {
  readonly key: string;
  /**
   * Whether the key is held down and this press is the browser's repeat of it.
   */
  readonly repeat: boolean;
  /**
   * The slot whose button has the keyboard, or undefined on Undo or Redo.
   */
  readonly slot: RailSlot | undefined;
  /**
   * Whether a flyout is open.
   */
  readonly flyoutOpen: boolean;
  /**
   * Whether a tooltip is shown for a button (design 4.6): Escape then hides it and goes no
   * further. Left out, none is.
   */
  readonly tooltipShown?: boolean;
}

/**
 * What one of the rail's own keys does: open the slot's flyout with the keyboard in it, close the
 * open flyout and leave the keyboard on its slot, give the keyboard to the board (closing any open
 * flyout first), or nothing.
 */
export type RailKeyAction = "open" | "close" | "tooltip" | "board" | null;

/**
 * What a key on a rail button does: Right opens a slot's flyout; Escape closes the open flyout
 * first and leaves the keyboard on its slot (fiveStars 09), then a shown tooltip, and with
 * neither gives the keyboard to the board; B gives the keyboard to the board. A held Escape closes once and its
 * repeats never move the keyboard on.
 */
export function railKeyAction(press: RailKey): RailKeyAction {
  if (press.key === "ArrowRight") {
    return press.slot !== undefined && press.slot.variants.length > 0 ? "open" : null;
  }
  if (press.key === "Escape") {
    if (press.flyoutOpen) return "close";
    // The tooltip goes first (the controller hides it), the keyboard stays on the button.
    if (press.tooltipShown === true) return press.repeat ? null : "tooltip";
    return press.repeat ? null : "board";
  }
  return press.key === "b" || press.key === "B" ? "board" : null;
}
