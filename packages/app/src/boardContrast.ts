/**
 * @module
 * The board's chrome in Windows high contrast (#230, ADR-0114). Forced colors drop box shadows,
 * which draw the floating cards' edges and the focus rings, so the rail, its flyouts, the canvas
 * controls, the minimap, who is here and the context toolbar would float with no edge and a
 * control with the keyboard would show nothing. In forced colors each gets a 1 pixel `CanvasText`
 * border, and whatever has the keyboard in the board's chrome a 2 pixel `Highlight` outline. The
 * kit's own popovers, menus and dialogs already have their forced color rules. The rules are
 * drawn once, with the board's stop.
 */

/**
 * The kit parts of the board's chrome that float over the board.
 */
export const FLOATING_CHROME = Object.freeze([
  ".nui-tool-rail",
  ".nui-tool-flyout",
  ".nui-zoom-control",
  ".nui-minimap",
  ".nui-avatar-stack",
  ".nui-context-toolbar",
  ".nui-board-actions",
]);

/**
 * Where the keyboard can be in the board's chrome: its regions, the context toolbar and the
 * board's own stop.
 */
const CHROME_FOCUS = [
  "[data-region]:focus-visible",
  "[data-region] :focus-visible",
  "[data-context-toolbar] :focus-visible",
].join(", ");

/**
 * The board chrome's forced color rules.
 */
export const BOARD_CONTRAST_CSS = `@media (forced-colors: active) {
  ${FLOATING_CHROME.join(", ")} { border: 1px solid CanvasText; }
  ${CHROME_FOCUS} { outline: 2px solid Highlight; outline-offset: 2px; }
  [data-board-focus]:focus-visible { outline-offset: -2px; }
}`;
