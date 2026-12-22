/**
 * @module
 * The title bar's sizes and states (design specification 4.1, #1720): the mark and Search sized so
 * the focus ring is whole at every bar height, and one hover fill, one held fill and one open fill
 * on the ground for every control the bar draws, so the mark, Search and the caption buttons
 * agree. The kit's build gives the caption buttons `sidebar-accent` for hover and for pressed (no
 * change between the two) and holds the mark's open fill in `sidebar-accent`; the specification
 * asks `accent-on-ground` for hover and for a panel showing, and `accent-on-ground-pressed` held.
 * Close keeps Windows' red, held a step deeper in the token `caption-close-pressed`. A key held on
 * a control (`data-key-press`, #1808) is a press like the pointer's. An inactive window steps
 * Search down with the mark and the caption glyphs.
 */
import { held } from "./kitPressed.ts";

/**
 * The caption buttons that take the ground's fills; Close keeps its red and a disabled Maximize
 * (a window that cannot be resized) takes no fill.
 */
const GROUND_CAPTION =
  '.nui-caption-buttons__button:not([data-action="close"]):not([aria-disabled="true"])';

/**
 * Close, as Windows draws it: the close color held a step deeper, its glyph unchanged.
 */
const CLOSE = '.nui-caption-buttons__button[data-action="close"]:not([aria-disabled="true"])';

/**
 * The reach of the focus ring past a control: its gap and its width.
 */
const RING_REACH = "(var(--focus-ring-gap) + var(--focus-ring-width))";

/**
 * The height of the bar's controls: `control-sm`, or what the bar leaves past the ring's reach on
 * both sides when it is shorter, and never under `hit-target-min` 24.
 */
const CONTROL_HEIGHT =
  `max(var(--hit-target-min), min(var(--control-sm), calc(var(--topbar-height) - ${RING_REACH} * 2)))`;

/**
 * The bar's controls are `control-sm` 32, or less when the bar is shorter than 40: a bar short of
 * the frame Windows keeps above the page on a maximized or snapped window (`--topbar-height`, which
 * the app sets from the shell's frame) leaves the ring's reach above and below the control and no
 * more, so the ring is whole in every window state. In the 40 strip each has 4 of ground above and
 * below; in a 33 strip, 25 tall, and never under 24 (`hit-target-min`). The mark keeps its center where it
 * was: its start is padded by half of what it lost, so it does not step 3.5 px toward the edge on
 * maximize. Spec 4.1 wrote 36 for a 52 tall bar (ADR-0516).
 */
export const TITLE_BAR_SIZE_CSS: string = [
  `:root .nui-title-bar__button { --nui-button-h: ${CONTROL_HEIGHT}; margin-inline-start: calc((var(--control-sm) - ${CONTROL_HEIGHT}) / 2); }`,
  `:root .nui-title-search { height: ${CONTROL_HEIGHT}; }`,
  ":root .nui-title-search .nui-search-trigger { --nui-button-h: 100%; height: 100%; }",
].join("\n");

/**
 * Hover and open on the ground, then held, in the order the cascade settles them: a held control
 * is darker than a hovered or open one.
 */
export const TITLE_BAR_STATES_CSS: string = [
  `:root .nui-title-search .nui-search-trigger:is(:hover, [data-hovered="true"]) { --nui-button-bg: var(--accent-on-ground); --nui-button-fg: var(--foreground); }`,
  `:root ${GROUND_CAPTION}:is(:hover, [data-hovered="true"]) { background: var(--accent-on-ground); }`,
  `:root .nui-title-bar__button[data-variant="ghost"][aria-expanded="true"] { --nui-button-bg: var(--accent-on-ground); }`,
  // Search's muted words read 4.16:1 on the held fill, under the 4.5:1 text needs; held they take the ink.
  `${held(".nui-title-search .nui-search-trigger")} { --nui-button-fg: var(--foreground); }`,
  `${held(GROUND_CAPTION)} { background: var(--accent-on-ground-pressed); }`,
  `${
    held(CLOSE)
  } { background: var(--caption-close-pressed); color: var(--caption-close-foreground); }`,
].join("\n");

/**
 * An inactive window (another window in front) steps Search and the line before the caption
 * buttons down with the mark and the glyphs, which the kit already dims: the label, the icon and the
 * key caps take `titlebar-inactive-foreground` (a deliberate 3:1, which WCAG exempts for an
 * inactive component), and the divider falls back to `border`. A pointer over Search wins over it, since a
 * pointer on the bar means the window is about to be used; held already takes the ink.
 */
export const TITLE_BAR_INACTIVE_CSS: string = [
  `:root .nui-title-bar[data-inactive="true"] .nui-title-search .nui-search-trigger { --nui-button-fg: var(--titlebar-inactive-foreground); --nui-kbd-fg: var(--titlebar-inactive-foreground); }`,
  `:root .nui-title-bar[data-inactive="true"] .nui-title-bar__divider { background: var(--border); }`,
  `:root .nui-title-bar[data-inactive="true"] .nui-title-search .nui-search-trigger:is(:hover, [data-hovered="true"]) { --nui-button-fg: var(--foreground); --nui-kbd-fg: var(--muted-foreground); }`,
].join("\n");

/**
 * The states under Windows' contrast themes, which drop fills: the open mark, Search under the
 * pointer or held, and held Close each draw an outline in `Highlight`, inside the control's box
 * (the caption buttons are flush to the window's edge), as the kit draws a hovered title bar part.
 */
export const TITLE_BAR_FORCED_COLORS_CSS: string = [
  "@media (forced-colors: active) {",
  `  :root .nui-title-bar__button[aria-expanded="true"], :root .nui-title-search .nui-search-trigger:is(:hover, [data-hovered="true"]), ${
    held(".nui-title-search .nui-search-trigger")
  }, ${
    held(CLOSE)
  } { outline: var(--focus-ring-width) solid Highlight; outline-offset: calc(var(--focus-ring-width) * -1); }`,
  "}",
].join("\n");
