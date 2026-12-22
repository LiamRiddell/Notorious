/**
 * @module
 * Leaves out CodeMirror's temporary height lock for a field whose box grows with its text (#1502).
 * Each time the text changes, CodeMirror sets a height on its content element while it redraws the
 * lines and clears it again, "since Chrome sometimes messes with the scroll position during DOM
 * mutation". That is two writes to the element's `style` attribute a keystroke, and the UI kit's
 * stylesheet has rules that read the attribute inside `:not()` and `:is()` (ADR-0307): Chromium
 * answers each write by styling everything inside the element again. In a note of 400 lines at 5%,
 * where every line is on screen, that is 6,180 elements and 12 ms of a keystroke that measured
 * 20 ms against a 16 ms budget; without the writes the restyle is a handful of elements.
 *
 * A field that grows with its text has no scroll position to protect, so its lock does nothing.
 * Only the `height` of the content element's own style is shadowed; every other write goes through.
 */
import { ignoreExpected } from "@notorious/validation/errors";

/**
 * The part of an element's style the lock leaves out: where its `height` is written.
 */
export interface LockedStyle {
  height: string;
}

/**
 * Makes writes to `style.height` do nothing, and reads of it answer the empty string, for as long
 * as `style` lives. Answers whether the lock was left out; a style that cannot be changed (a
 * frozen object, an engine that refuses) keeps its lock and the field works as it did.
 */
export function leaveOutHeightLock(style: LockedStyle): boolean {
  try {
    Object.defineProperty(style, "height", {
      configurable: true,
      get: () => "",
      set: () => {},
    });
    return true;
  } catch (error) {
    // A style that refuses the property keeps CodeMirror's lock; any other failure is passed on.
    ignoreExpected(error, TypeError);
    return false;
  }
}
