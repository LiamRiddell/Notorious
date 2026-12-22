/**
 * @module
 * Keeps the kit's submenus inside the window (#1110). The kit's Menu opens a submenu on the side
 * asked for unless the window has no room there for a panel as wide as the menu it opens from;
 * but a submenu is as wide as its rows need (up to 640 pixels), so a Preferences submenu 320 wide
 * opened beside a 280 wide menu ran off the window's right edge, its switches cut in half. This
 * measures each submenu panel as it opens and puts it on the side with room, or, when neither side
 * has room, on the side with more and no wider than that room, so a row is cut by an ellipsis and
 * never by the edge of the window. The kit is vendored and not edited; the ask for it to measure
 * the panel is in docs/open-questions.md.
 *
 * The rules are functions of numbers (`fitPanel`, `shiftIntoWindow`, `moreRows`) and the style
 * rules the menus take (`MENU_CSS`), here; `menuFitDom.ts` measures the page and applies them, and
 * `installMenuFit` runs it for each menu the page draws, from a mutation observer, so a menu is
 * placed before it is first drawn.
 *
 * The kit's menu also stops at 384 pixels and scrolls with nothing to say so. The page says on
 * each menu which edge has rows beyond it (`moreRows`, `data-more`), and `MENU_SCROLL_CUE_CSS`
 * draws a shadow there. A dialog's body scrolls the same way when the dialog meets the window, so
 * the page says the same on it and `DIALOG_SCROLL_CUE_CSS` draws the same shadow there (#1187).
 *
 * The kit gives its top-level menu one row in the tab order and each submenu none, so a submenu
 * that scrolls gave the keyboard no reach to its scroll as assistive technology and the
 * accessibility check read it. The page gives each submenu panel the row `tabStopOf` chooses as
 * its tab stop, as the kit does for its top-level menu (#1433).
 *
 * The kit places a menu from its `scrollHeight`, which counts a submenu drawn inside it, and lifts
 * the submenu by what runs past the window's foot, which changes that height. `placementHeight` is
 * the height the page lets the kit read while a submenu is open, so a short menu low in the window
 * with a tall submenu is placed once and settles (#1452).
 */

/**
 * How far a menu stays from the window's edge, in pixels: the kit's `space-2`.
 */
export const MENU_MARGIN = 8;

/**
 * The narrowest a panel is made to fit a window, in pixels, so a row still holds its icon and the
 * start of its label.
 */
export const MIN_PANEL_WIDTH = 96;

/**
 * The side of its menu a panel is drawn on, as the screen sees it.
 */
export type PanelPlace = "left" | "right";

/**
 * Where a submenu panel is and what it opens from, in window pixels.
 */
export interface PanelGeometry {
  /**
   * The side of the menu the panel is drawn on now.
   */
  readonly place: PanelPlace;
  readonly panelLeft: number;
  readonly panelRight: number;
  /**
   * The menu the panel opens from.
   */
  readonly menuLeft: number;
  readonly menuRight: number;
  /**
   * The window's width.
   */
  readonly viewportWidth: number;
}

/**
 * Where a panel goes: its side, and the widest it may be when neither side holds it whole.
 */
export interface PanelFit {
  readonly place: PanelPlace;
  readonly maxWidth: number | null;
}

/**
 * Whether every number is an ordinary measurement of a drawn page.
 */
function measured(...values: readonly number[]): boolean {
  return values.every((value) => Number.isFinite(value));
}

/**
 * Where a submenu panel goes so that it stays inside the window. It stays where it is when it
 * fits; else it moves to the other side of its menu when it fits there; else it takes the side with
 * more room and is no wider than that room (never under MIN_PANEL_WIDTH), the best a window
 * narrower than the panel allows. Numbers that are not measurements leave the panel where it is.
 */
export function fitPanel(geometry: PanelGeometry): PanelFit {
  const { place, panelLeft, panelRight, menuLeft, menuRight, viewportWidth } = geometry;
  const unchanged: PanelFit = { place, maxWidth: null };
  if (!measured(panelLeft, panelRight, menuLeft, menuRight, viewportWidth)) return unchanged;
  const width = panelRight - panelLeft;
  if (width <= 0 || viewportWidth <= 0) return unchanged;
  // The space between the menu's edge and the panel is the menu's padding and border.
  const gap = Math.max(0, place === "right" ? panelLeft - menuRight : menuLeft - panelRight);
  const roomRight = viewportWidth - MENU_MARGIN - (menuRight + gap);
  const roomLeft = menuLeft - gap - MENU_MARGIN;
  const room = (side: PanelPlace): number => side === "right" ? roomRight : roomLeft;
  const other: PanelPlace = place === "right" ? "left" : "right";
  if (room(place) >= width) return unchanged;
  if (room(other) >= width) return { place: other, maxWidth: null };
  const best = room(other) > room(place) ? other : place;
  return { place: best, maxWidth: Math.max(MIN_PANEL_WIDTH, Math.floor(room(best))) };
}

/**
 * Where the top of a menu `height` tall goes so that it lies inside a window `viewportHeight`
 * tall, MENU_MARGIN from each edge: where it is when it fits, moved up by what runs past the foot,
 * and never above the margin. A menu taller than the window sits at the margin. Numbers that are
 * not measurements leave it where it is.
 */
export function shiftIntoWindow(top: number, height: number, viewportHeight: number): number {
  if (!measured(top, height, viewportHeight) || height <= 0 || viewportHeight <= 0) return top;
  const lowest = viewportHeight - MENU_MARGIN - height;
  return Math.max(MENU_MARGIN, Math.min(top, lowest));
}

/**
 * How far a submenu panel is lifted so that its foot lies MENU_MARGIN inside a window
 * `viewportHeight` tall: what runs past that line, and no more than the room above it leaves (the
 * panel's top stays MENU_MARGIN from the window's top). Zero for a panel that fits and for numbers
 * that are not measurements. `top` and `bottom` are the panel's box at rest: the kit lifts a panel
 * from the box it has while it enters, scaled by its enter motion, and so lifts it too little
 * (#2543).
 */
export function panelLift(top: number, bottom: number, viewportHeight: number): number {
  if (!measured(top, bottom, viewportHeight) || viewportHeight <= 0 || bottom <= top) return 0;
  const over = bottom - (viewportHeight - MENU_MARGIN);
  if (over <= 0) return 0;
  return Math.min(over, Math.max(top - MENU_MARGIN, 0));
}

/**
 * Which rows of a menu are out of sight: above, below, or neither.
 */
export interface MoreRows {
  readonly above: boolean;
  readonly below: boolean;
}

/**
 * The values of `overflow-y` with which a box scrolls its own rows.
 */
const SCROLLING_OVERFLOWS: ReadonlySet<string> = new Set(["auto", "scroll", "overlay"]);

/**
 * Whether a box whose computed `overflow-y` is `overflowY` scrolls what it holds. A menu with a
 * submenu open does not (#1186): the kit sets `overflow: visible` on it so the submenu is not
 * clipped, and the submenu, drawn inside the menu, then adds to the menu's `scrollHeight` though
 * the menu has nothing to scroll to.
 */
export function scrollsOnItsOwn(overflowY: string): boolean {
  return SCROLLING_OVERFLOWS.has(overflowY.trim().toLowerCase());
}

/**
 * Whether a menu has rows out of sight above or below, from how far it is scrolled, how tall it is
 * and how tall its rows are, and its computed `overflow-y`. A menu that fits, a sub-pixel
 * overflow, a box that does not scroll (a menu with a submenu open, #1186), and numbers that are
 * not measurements have none.
 */
export function moreRows(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  overflowY = "auto",
): MoreRows {
  const none: MoreRows = { above: false, below: false };
  if (!scrollsOnItsOwn(overflowY)) return none;
  if (!measured(scrollTop, clientHeight, scrollHeight)) return none;
  const hidden = scrollHeight - clientHeight;
  if (hidden <= 1) return none;
  return { above: scrollTop > 1, below: scrollTop < hidden - 1 };
}

/**
 * What the tab stop rule reads of one row of a menu: whether the kit draws it highlighted (the
 * row under the pointer or the keys, or the row whose submenu is open) and whether it is dimmed.
 */
export interface MenuRowState {
  readonly highlighted: boolean;
  readonly disabled: boolean;
}

/**
 * Which row of a submenu is its one tab stop (#1433), as the kit chooses it for its top-level
 * menu: the highlighted row that is not dimmed, else the first row that is not dimmed, else none
 * (-1). The kit gives every submenu row `tabindex=-1`, so a submenu that scrolls had no row the
 * keyboard reaches by Tab, and the accessibility check found no keyboard access to its scroll.
 */
export function tabStopOf(rows: readonly MenuRowState[]): number {
  const highlighted = rows.findIndex((row) => row.highlighted && !row.disabled);
  if (highlighted >= 0) return highlighted;
  return rows.findIndex((row) => !row.disabled);
}

/**
 * The style rule that lets a menu with submenus be as tall as the window (#1110). The kit's menu
 * stops at 384 pixels and scrolls, but it cannot scroll while a submenu is open, since a scrolling
 * box would clip the submenu: then it shows every row and the rows past 384 pixels spill out below
 * its border. So a menu that has submenus keeps all its rows while it fits the window, and
 * `keepMenuInWindow` lifts it to lie inside it; one taller than the window scrolls as before.
 */
export const MENU_HEIGHT_CSS =
  `.nui-menu:not(.nui-menu__panel):has(.nui-menu__sub) { --nui-menu-max-h: calc(100dvh - ${
    MENU_MARGIN * 2
  }px); }`;

/**
 * The height the kit counts a menu as when it places it (#1452): `scrollHeight`, the whole of what
 * the menu holds, except while one of its submenus is open. The kit places a menu from
 * `max(height, scrollHeight)` and then lifts each submenu panel by what runs past the window's
 * foot, but a panel is drawn inside its menu, so it counted in the menu's `scrollHeight`, and lifting
 * it changed that height. A short menu opened low in the window whose submenu is taller than the
 * menu was placed from one height, lifted its panel, was placed from the other, and so on until
 * React gave up on the loop. A menu with a submenu open does not scroll (the kit shows it whole), so
 * its own height is what it holds, and the placement measures the menu alone and settles. Numbers
 * that are not measurements leave `scrollHeight` as it is.
 */
export function placementHeight(
  submenuOpen: boolean,
  clientHeight: number,
  scrollHeight: number,
): number {
  if (!submenuOpen || !measured(clientHeight, scrollHeight) || clientHeight <= 0) {
    return scrollHeight;
  }
  return clientHeight;
}

/**
 * How tall the shadow that shows a menu scrolls is, in pixels.
 */
const CUE_HEIGHT = 12;

/**
 * The style rules that show a menu that scrolls (#1110): a soft shadow at the edge that has more
 * rows beyond it, as `installMenuFit` says on the menu in `data-more`. The kit's menu stops at 384
 * pixels, about ten rows, and then scrolls with nothing to say so, which left a row cut in half
 * at the foot. The two shadows are the menu's own pseudo-elements, sticky to its top and its foot
 * and taking no room; they read on the solid menu and the frosted one alike, and are drawn by a
 * rule rather than an animation, so a picture of the menu shows them.
 */
export const MENU_SCROLL_CUE_CSS = `.nui-menu::before, .nui-menu::after {
  content: ""; flex: none; position: sticky; z-index: 2; height: ${CUE_HEIGHT}px;
  pointer-events: none; opacity: 0; transition: opacity 120ms linear;
}
.nui-menu::before {
  top: 0; margin-bottom: -${CUE_HEIGHT}px;
  background: linear-gradient(color-mix(in srgb, var(--foreground) 22%, transparent), transparent);
}
.nui-menu::after {
  bottom: 0; margin-top: -${CUE_HEIGHT}px;
  background: linear-gradient(transparent, color-mix(in srgb, var(--foreground) 22%, transparent));
}
.nui-menu[data-more~="above"]::before, .nui-menu[data-more~="below"]::after { opacity: 1; }`;

/**
 * The style rules that show a tool flyout the kit cut to the window's height scrolls (#3204), as a
 * menu's do: the same soft shadow at the edge that has more beyond it, from `data-more`, which
 * `installMenuFit` sets on the flyout. Only a cut flyout (the kit gives it an inline `max-height`)
 * has them, so a flyout that fits is drawn as it was.
 */
export const FLYOUT_SCROLL_CUE_CSS = `.nui-tool-flyout[style*="max-height"]::before,
.nui-tool-flyout[style*="max-height"]::after {
  content: ""; flex: none; position: sticky; z-index: 2; height: ${CUE_HEIGHT}px;
  pointer-events: none; opacity: 0; transition: opacity 120ms linear;
}
.nui-tool-flyout[style*="max-height"]::before {
  top: 0; margin-bottom: -${CUE_HEIGHT}px;
  background: linear-gradient(color-mix(in srgb, var(--foreground) 22%, transparent), transparent);
}
.nui-tool-flyout[style*="max-height"]::after {
  bottom: 0; margin-top: -${CUE_HEIGHT}px;
  background: linear-gradient(transparent, color-mix(in srgb, var(--foreground) 22%, transparent));
}
.nui-tool-flyout[data-more~="above"]::before, .nui-tool-flyout[data-more~="below"]::after {
  opacity: 1;
}`;

/**
 * The style rules that show a dialog's body scrolls (#1187), as a menu's do: the kit's dialog body
 * scrolls on its own when the dialog meets the window, and showed a heading or a row cut in half
 * above the footer with nothing to say the options below it were there. The shadows are the
 * body's own sticky pseudo-elements, as wide as the body with its inline padding, and each takes
 * back its height and the body's gap between fields, so no field moves. A sticky box stops at the
 * body's padding, so each is let past it by the kit's padding on that side (space-5 above and
 * space-2 below, panel-padding with no header or no footer) and lies on the body's very edge.
 */
export const DIALOG_SCROLL_CUE_CSS = `.nui-dialog__body::before, .nui-dialog__body::after {
  content: ""; flex: none; position: sticky; z-index: 2; height: ${CUE_HEIGHT}px;
  margin-inline: calc(-1 * var(--dialog-padding));
  pointer-events: none; opacity: 0; transition: opacity 120ms linear;
}
.nui-dialog__body::before {
  top: calc(-1 * var(--space-5)); margin-bottom: calc(-${CUE_HEIGHT}px - var(--field-gap));
  background: linear-gradient(color-mix(in srgb, var(--foreground) 22%, transparent), transparent);
}
.nui-dialog__body::after {
  bottom: calc(-1 * var(--space-2)); margin-top: calc(-${CUE_HEIGHT}px - var(--field-gap));
  background: linear-gradient(transparent, color-mix(in srgb, var(--foreground) 22%, transparent));
}
.nui-dialog[data-header="false"] .nui-dialog__body::before { top: calc(-1 * var(--dialog-padding-top)); }
.nui-dialog[data-footer="false"] .nui-dialog__body::after { bottom: calc(-1 * var(--dialog-padding)); }
.nui-dialog__body[data-more~="above"]::before, .nui-dialog__body[data-more~="below"]::after {
  opacity: 1;
}`;

/**
 * Every style rule the menus and dialogs take from the app: the menus' height, and the scroll
 * shadows of a menu, of a dialog's body and of a tool flyout cut to the window.
 */
export const MENU_CSS =
  `${MENU_HEIGHT_CSS}\n${MENU_SCROLL_CUE_CSS}\n${DIALOG_SCROLL_CUE_CSS}\n${FLYOUT_SCROLL_CUE_CSS}`;
