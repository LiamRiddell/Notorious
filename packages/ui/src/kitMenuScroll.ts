/**
 * @module
 * Where a menu that scrolls stops when the keyboard moves to its first or last row, which the kit's
 * build does not carry yet. The kit asks the browser to scroll the row into view ("nearest"), and
 * the menu's own padding (`--nui-menu-pad`) is not part of the row, so Home left the first row in
 * sight with the padding above it still scrolled away, and the menu never came back to its top. The
 * scroll padding of the menu is that padding, so a row scrolled to an edge brings the padding
 * with it, and Home reaches the top and End the bottom.
 *
 * The fix belongs in the kit itself: it goes to the kit's owner with the next sync, as every
 * amendment does (`kitAmendments.ts`), and is listed in docs/product/ui/tokens.md under "What the
 * kit's build does not carry yet". This module is deleted when a synced build carries
 * `scroll-padding-block` on `.nui-menu`. The `Kit/Menu fit` stories hold it meanwhile: Home must
 * bring the menu back to a `scrollTop` of 0 and End to its last pixel.
 */

/**
 * The menu's scroll padding: its own padding, at both ends.
 */
export const MENU_SCROLL_CSS: string = `.nui-menu { scroll-padding-block: var(--nui-menu-pad); }`;
