/**
 * @module
 * Where the keyboard goes when the main menu is closed with Escape: back to the control that
 * opened it. The menu opens beside the navigation panel's Main menu row, or under the mark in the
 * title bar when it was opened from there, so the row is the way back in the first case and the
 * mark in the second.
 */

/**
 * The id of the title bar's mark, the button that opens the main menu there.
 */
export const TITLEBAR_MENU_ID = "titlebar-menu";

/**
 * Something that can take the keyboard.
 */
export interface Focusable {
  readonly focus: () => void;
}

/**
 * The control to give the keyboard back to: `anchor`, the row the menu opened beside, while it is
 * still in the page, otherwise the title bar's mark found by `find`, or null when neither is there.
 *
 * @param anchor The row the menu was opened beside, or null when it opened under the mark.
 * @param isInPage Whether the anchor is still in the page (the panel may have closed since).
 * @param find Finds a control by its id.
 */
export function mainMenuReturnTarget(
  anchor: Focusable | null,
  isInPage: (anchor: Focusable) => boolean,
  find: (id: string) => Focusable | null,
): Focusable | null {
  if (anchor !== null && isInPage(anchor)) return anchor;
  return find(TITLEBAR_MENU_ID);
}
