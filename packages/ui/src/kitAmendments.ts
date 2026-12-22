/**
 * @module
 * Rules the design specification gives the kit that the kit's build in `src/kit/` does not carry
 * yet. Each goes to the kit's owner with the next sync, as tokens.md "Sizes added here" describes,
 * and leaves this file when a synced build carries it. The page puts the sheet after the kit's
 * own, so a rule wins over the kit's rule it amends; each is also written one step more specific,
 * so it still wins in a sheet that lists it first (ADR-0410). The list of what goes to the kit's
 * owner is in docs/product/ui/tokens.md, "What the kit's build does not carry yet".
 */
import { BREATH_CSS } from "./kitBreath.ts";
import { MORE_CONTRAST_CSS } from "./kitContrast.ts";
import { FOCUS_CSS } from "./kitFocus.ts";
import { MATERIAL_CSS } from "./kitMaterial.ts";
import { DISABLED_CSS, PRESSED_CSS } from "./kitPressed.ts";
import { REDUCED_MOTION_CSS } from "./kitReducedMotion.ts";
import {
  TITLE_BAR_FORCED_COLORS_CSS,
  TITLE_BAR_INACTIVE_CSS,
  TITLE_BAR_SIZE_CSS,
  TITLE_BAR_STATES_CSS,
} from "./kitTitleBar.ts";
import { STICKY_PAPER_CSS, STICKY_SWATCH_EDGE_CSS } from "./kitSticky.ts";
import { EMPTY_STATE_CSS } from "./kitEmptyState.ts";
import { MEDIA_PANEL_CSS } from "./kitMediaPanel.ts";
import { MOTION_DEMO_CSS, SWAP_STACK_CSS } from "./kitMotionDemo.ts";
import { CHAT_STREAM_CSS } from "./kitChatStream.ts";
import { MENU_SCROLL_CSS } from "./kitMenuScroll.ts";
import { NOTE_FACE_CSS } from "./kitNoteFace.ts";
import { NAVIGATION_PANEL_CSS, RADIO_TARGET_CSS, SETTINGS_SIDEBAR_CSS } from "./kitNavigation.ts";
import { ROW_DRAG_CSS } from "./kitRowDrag.ts";
import {
  HOME_CARD_PRESS_CSS,
  HOME_CARDS_CSS,
  HOME_CHIPS_CSS,
  HOME_MOTION_CSS,
  HOME_START_CSS,
} from "./kitHome.ts";

/**
 * Every floating island at one geometry (design philosophy, "Chrome geometry"; Miro measured on
 * 19 November 2026): `radius-island` 16 on each toolbar variant that floats with its tools at
 * `radius-island-item` 12, so the corners nest, `island-padding` 4 inside the card island, and a
 * horizontal card island at least `island-size` 48 tall. The zoom card's tools grow to
 * `island-control` 40 and the card is `zoom-card-width` 238 wide, the level taking what its four tools leave
 * and the minimap above it as wide (Miro's measured card, ADR-0462), and the context toolbar's cells take the same radius as the rail's. The
 * context toolbar's bar is padded `0 island-padding` with its cells `space-0-5` apart, each cell's
 * target reaching its neighbor's and no further, and its rules `space-8` 32 tall, centered, with
 * `space-1` either side (design specification 4.4.1; Miro measures padding 0 4 and gap 2). A cell
 * with a chevron and no label is Miro's 44: its 24 glyph and 16 chevron touch, inside `space-0-5`
 * either side, so the glyph sits 2 from the cell's edge rather than flush (ADR-0419 V50, #2062).
 */
export const ISLAND_CSS: string = [
  ':root .nui-toolbar:is([data-variant="card"], [data-variant="glass"], [data-variant="surface"], [data-variant="ink"]) { --nui-tool-radius: var(--radius-island-item); border-radius: var(--radius-island); }',
  ':root .nui-toolbar[data-variant="card"] { --nui-toolbar-inset: var(--island-padding); padding: var(--island-padding); }',
  ':root .nui-toolbar[data-variant="card"]:not([data-orientation="vertical"]) { min-height: var(--island-size); }',
  ':root .nui-zoom-control[data-variant="card"] .nui-toolbar-button { --nui-tool-size: var(--island-control); }',
  ':root .nui-zoom-control[data-variant="card"] .nui-toolbar { width: var(--zoom-card-width); }',
  ':root .nui-zoom-control[data-variant="card"] .nui-zoom-control__level { flex: 1 1 auto; min-width: 0; padding-inline: 0; }',
  ':root .nui-zoom-control[data-variant="card"] .nui-zoom-control__map .nui-minimap { width: var(--zoom-card-width); }',
  ":root .nui-context-toolbar__bar { height: var(--island-size); padding: 0 var(--island-padding); gap: var(--space-0-5); }",
  ":root .nui-context-toolbar__btn { --nui-tool-size: var(--island-control); --nui-hit: calc(var(--island-control) + var(--space-0-5)); border-radius: var(--radius-island-item); }",
  ":root .nui-context-toolbar__rule { align-self: stretch; height: auto; margin-block: 0; margin-inline: calc(var(--space-1) - var(--space-0-5)); }",
  ':root .nui-context-toolbar__dropdown:not([data-label="shown"]) { gap: 0; padding-inline: var(--space-0-5); }',
].join("\n");

/**
 * Every floating surface that is not a toolbar takes the island's radius too: tool flyouts, the
 * context toolbar's bar, the style popover, popovers, the minimap (its map at `radius-lg`), the
 * find bar (its field at `radius-island-item`, nested in the bar's padding), toasts and a canvas
 * banner that is not a pill. One radius per role, as principle 6 asks; menus take their own
 * (`MENU_GEOMETRY_CSS`, ADR-0429).
 */
export const FLOATING_RADIUS_CSS: string = [
  ":root :is(.nui-tool-flyout, .nui-context-toolbar__bar, .nui-style-popover, .nui-popover, .nui-minimap, .nui-find-bar, .nui-toast) { border-radius: var(--radius-island); }",
  ':root .nui-banner[data-placement="canvas"]:not([data-shape="pill"]) { border-radius: var(--radius-island); }',
  ":root .nui-minimap__map { border-radius: var(--radius-lg); }",
  ":root .nui-find-bar__field { border-radius: var(--radius-island-item); }",
].join("\n");

/**
 * A tool flyout at Miro's measured geometry (ADR-0425): `flyout-padding` 12 inside (the grid of
 * three tiles keeps its 200 inner width, so the flyout is 224 wide), list rows `flyout-row` 40 at
 * `radius-island-item` 12 with `row-padding-x` and their labels in `text-small` 14, and the Sticky
 * note tool's colors as `swatch-sticky` 50 squares with square corners, two to a row `space-2`
 * apart as Miro's are (ADR-0461), the flyout 136 wide to hold them and the 112 wide last button
 * Miro's Stack is, drawn as one: no icon, the label centered in `text-body-medium` at weight 600
 * on `secondary` at `radius-md`. Each swatch fills its cell with a 1 px edge in its own paper's
 * edge token, so the current ring and the focus ring follow the square, and a swatch names its color
 * in a tooltip bubble above it, which shows after `duration-tooltip-delay` of hover (at once under
 * the keyboard's focus) and fades in over `duration-fast`, the flyout not clipping it (a recorded kit
 * patch replaces the native title). A
 * list flyout is `flyout-width` 240 (its rows 216 inside the padding), and every flyout opens level
 * with the top of the tools island, as Miro's do (a recorded kit patch to the rail's `railSpot`). A
 * flyout of compact tiles (`data-tiles="compact"`, or the rail's `data-flyout-tiles="compact"` when
 * the kit draws the flyout itself, the Frame presets) is `flyout-tiles-width` 184
 * with its tiles `tile-compact-width` by `tile-compact-height` (44 by 46), three to a row spread
 * across it, each icon over a `text-small` label.
 */
export const FLYOUT_CSS: string = [
  ":root .nui-tool-flyout { --nui-flyout-grid: calc(var(--nui-tile) * 3 + var(--space-1) * 2 + var(--flyout-padding) * 2); padding: var(--flyout-padding); }",
  ':root .nui-tool-flyout[data-layout="list"] { width: var(--flyout-width); min-width: var(--flyout-width); max-width: var(--flyout-width); }',
  ':root :is(.nui-tool-flyout[data-tiles="compact"], [data-tool-rail][data-flyout-tiles="compact"] .nui-tool-flyout) { --nui-flyout-grid: var(--flyout-tiles-width); }',
  ':root :is(.nui-tool-flyout[data-tiles="compact"], [data-tool-rail][data-flyout-tiles="compact"] .nui-tool-flyout) .nui-tool-flyout__tiles { grid-template-columns: repeat(3, var(--tile-compact-width)); justify-content: space-between; row-gap: var(--space-1); }',
  ':root :is(.nui-tool-flyout[data-tiles="compact"], [data-tool-rail][data-flyout-tiles="compact"] .nui-tool-flyout) .nui-tool-flyout__tile { --nui-hit: var(--tile-compact-height); width: var(--tile-compact-width); height: var(--tile-compact-height); padding: var(--space-0-5) 0; gap: 0; }',
  ':root :is(.nui-tool-flyout[data-tiles="compact"], [data-tool-rail][data-flyout-tiles="compact"] .nui-tool-flyout) .nui-tool-flyout__tile-label { font: var(--text-small) var(--font-sans); }',
  ":root .nui-tool-flyout__row { --nui-hit: var(--flyout-row); height: var(--flyout-row); padding-inline: var(--row-padding-x); border-radius: var(--radius-island-item); }",
  ":root .nui-tool-flyout__row-label.text-body { font: var(--text-small) var(--font-sans); }",
  ':root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell[data-cols="2"]) { --nui-flyout-grid: calc(var(--swatch-sticky) * 2 + var(--space-2) + var(--space-1) + var(--flyout-padding) * 2); }',
  ':root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell[data-cols="2"]) .nui-tool-flyout__row { justify-content: center; border-radius: var(--radius-md); background: var(--secondary); }',
  ':root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell[data-cols="2"]) .nui-tool-flyout__row:hover { background: var(--accent); }',
  ':root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell[data-cols="2"]) .nui-tool-flyout__row-icon { display: none; }',
  ':root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell[data-cols="2"]) .nui-tool-flyout__row-label.text-body { font-size: var(--text-body-medium-size); line-height: var(--text-body-medium-line); font-weight: 600; }',
  ":root .nui-tool-flyout__swatches { grid-template-columns: repeat(3, var(--swatch-sticky)); gap: var(--space-2); }",
  ':root .nui-tool-flyout__swatches:has(> [data-cols="2"]) { grid-template-columns: repeat(2, var(--swatch-sticky)); }',
  ":root .nui-tool-flyout__swatch-cell { --nui-hit: var(--swatch-sticky); width: var(--swatch-sticky); height: var(--swatch-sticky); border-radius: 0; }",
  ":root .nui-tool-flyout__swatch { width: 100%; height: 100%; border-radius: 0; }",
  ":root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell) { overflow: visible; }",
  // A flyout the kit has cut to the window's height (it then carries an inline max-height) scrolls
  // instead (#3204); a scroll area clips, so the color-name bubbles, which hang outside it, are not
  // drawn. A focused cell scrolls into view `space-2` clear of the edge, so its focus ring (outside
  // the cell) is not clipped, and the scrollbar is the kit's thin one, as its other scrolling surfaces.
  ':root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell)[style*="max-height"] { overflow-y: auto; scroll-padding: var(--space-8) var(--space-2) var(--space-2); scrollbar-width: thin; }',
  ':root .nui-tool-flyout[style*="max-height"] .nui-tool-flyout__swatch-tip { display: none; }',
  // So the color is still named, the swatches section's heading stays at the top of the flyout while it
  // scrolls and carries the hovered or focused swatch's name at its end, where nothing clips it (#3235).
  // A flyout that fits draws no caption and keeps its bubbles.
  ":root .nui-tool-flyout__heading-name { display: none; }",
  ':root .nui-tool-flyout[style*="max-height"] .nui-tool-flyout__section[data-kind="swatches"] > .nui-tool-flyout__heading { position: sticky; top: calc(var(--flyout-padding) * -1); z-index: 1; display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); margin-top: calc(var(--flyout-padding) * -1); padding-top: calc(var(--flyout-padding) + var(--space-1)); padding-bottom: var(--space-1); background: var(--card); }',
  ':root .nui-tool-flyout[style*="max-height"] .nui-tool-flyout__heading-name { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--foreground); }',
  ":root .nui-tool-flyout__swatch-cell { position: relative; }",
  ":root .nui-tool-flyout__swatch-tip { visibility: hidden; }",
].join("\n");

/**
 * Every swatch-like picker grows under the pointer and gives under a press: the tool flyout's
 * sticky colors and the style popover's colors scale to `scale-swatch-hover` and to
 * `scale-pressed` over `duration-fast` on `ease-standard` (1.07, as Miro's, ADR-0425). Reduced motion,
 * the motion policy's mark on the root (ADR-0412), keeps the hover ring and drops the scale. A held Enter or Space presses as the pointer does,
 * through the `data-key-press` mark `markKeyPresses` (keyPress.ts) sets. Any swatch the app or a
 * plugin draws itself joins by carrying `data-swatch`, on its button or on the swatch inside one
 * (the context toolbar's choice grid, the style swatches), so one rule covers every color choice.
 */
export const SWATCH_HOVER_CSS: string = [
  ":root:not([data-reduced-motion]) :is(.nui-tool-flyout__swatch, .nui-style-popover__swatch, [data-swatch]) { transition: transform var(--duration-fast) var(--ease-standard), box-shadow var(--duration-fast) var(--ease-standard); }",
  ":root:not([data-reduced-motion]) .nui-tool-flyout__swatch-cell:hover:not(:disabled) .nui-tool-flyout__swatch, :root:not([data-reduced-motion]) .nui-style-popover__swatch:hover:not(:disabled), :root:not([data-reduced-motion]) button:hover:not(:disabled) > [data-swatch], :root:not([data-reduced-motion]) button[data-swatch]:hover:not(:disabled) { transform: scale(var(--scale-swatch-hover)); }",
  ':root:not([data-reduced-motion]) .nui-tool-flyout__swatch-cell:is(:active, [data-key-press="true"]):not(:disabled) .nui-tool-flyout__swatch, :root:not([data-reduced-motion]) .nui-style-popover__swatch:is(:active, [data-key-press="true"]):not(:disabled), :root:not([data-reduced-motion]) button:is(:active, [data-key-press="true"]):not(:disabled) > [data-swatch], :root:not([data-reduced-motion]) button[data-swatch]:is(:active, [data-key-press="true"]):not(:disabled) { transform: scale(var(--scale-pressed)); }',
].join("\n");

/**
 * Chrome takes presses only on its visible material (design philosophy, chrome geometry). The
 * kit's ZoomControl wraps its card and the minimap in boxes as wide as the wider of the two, so
 * with the minimap open a transparent 85 by 140 pixel box beside the map took every press meant
 * for the board (#1789). The wrappers (the control, its row, its map slot and its menu slot) pass
 * presses through; the card, the minimap and the open menu inside them take them again.
 */
export const ISLAND_PRESS_CSS = [
  ":root .nui-zoom-control, :root .nui-zoom-control__row, :root .nui-zoom-control__map,",
  ":root .nui-zoom-control__menu { pointer-events: none; }",
  ":root .nui-zoom-control > .nui-toolbar, :root .nui-zoom-control__row > .nui-toolbar,",
  ":root .nui-zoom-control__map > *, :root .nui-zoom-control__menu > * { pointer-events: auto; }",
].join("\n");

/**
 * Every menu at Miro's measured geometry (ADR-0429): a `radius-menu` 20 shell padded
 * `menu-padding` 6, one-line rows `menu-row` 32 at `radius-menu-row` 12 with `text-small` 14
 * words, at both sizes, and a glyph in a row `icon-sm` 16 centered in the kit's leading column (the
 * kit names no size for it and draws `md` 18, #2514); a row with a description keeps the kit's
 * taller row. The geometry only:
 * which rows a menu holds and their order belong to the menus themselves.
 */
export const MENU_GEOMETRY_CSS: string = [
  ":root .nui-menu { --nui-menu-row: var(--menu-row); --nui-menu-radius: var(--radius-menu-row); --nui-menu-pad: var(--menu-padding); border-radius: var(--radius-menu); }",
  ':root .nui-menu[data-size="sm"] { --nui-menu-row: var(--menu-row); --nui-menu-radius: var(--radius-menu-row); }',
  ':root .nui-menu[data-empty="true"] { min-height: var(--menu-row); }',
  ":root .nui-menu { font-size: var(--text-small-size); line-height: var(--text-small-line); }",
  ":root .nui-menu__text:is(.text-body-medium, .text-label) { font-size: var(--text-small-size); line-height: var(--text-small-line); font-weight: 400; }",
  ":root .nui-menu__lead .nui-icon { width: var(--icon-sm); height: var(--icon-sm); }",
].join("\n");

/**
 * Every menu enters from its anchor on the motion ladder (design specification 5.2, Miro's 300 ms
 * on cubic-bezier(0.19, 1, 0.22, 1)): opacity from 0 with `scale-menu-enter` and `space-1` of
 * travel, over `duration-slow` on `ease-out-expo`, from its start edge's top corner. A host that
 * holds a closing menu for one more beat (`packages/app/src/menuExit.ts`) marks it, or the panel
 * that holds it, `data-menu-closing`, and it leaves toward its anchor over `duration-swap` on
 * `ease-exit`, taking no press. Reduced motion, the motion policy's mark on the root (ADR-0412),
 * fades it in over `duration-fast` and drops the exit.
 */
export const MENU_MOTION_CSS: string = [
  "@keyframes nui-menu-enter { from { opacity: 0; transform: translateY(calc(var(--space-1) * -1)) scale(var(--scale-menu-enter)); } }",
  "@keyframes nui-menu-exit { to { opacity: 0; transform: translateY(calc(var(--space-1) * -1)) scale(var(--scale-menu-enter)); } }",
  "@keyframes nui-menu-fade { from { opacity: 0; } }",
  ":root [data-menu-closing] { pointer-events: none; }",
  ":root:not([data-reduced-motion]) .nui-menu { transform-origin: top left; animation: nui-menu-enter var(--duration-slow) var(--ease-out-expo) both; }",
  ":root:not([data-reduced-motion]) .nui-menu:dir(rtl) { transform-origin: top right; }",
  ":root:not([data-reduced-motion]) [data-menu-closing] { animation: nui-menu-exit var(--duration-swap) var(--ease-exit) both; }",
  ":root[data-reduced-motion] .nui-menu { animation: nui-menu-fade var(--duration-fast) var(--ease-standard) both; }",
  // A panel that holds a flat menu (the zoom menu) enters and leaves as one: the menu inside it
  // plays nothing of its own, so it never replays its enter while the panel leaves.
  ":root [data-menu-panel] .nui-menu { animation: none; }",
  ":root:not([data-reduced-motion]) [data-menu-panel]:not([data-menu-closing]) { transform-origin: top left; animation: nui-menu-enter var(--duration-slow) var(--ease-out-expo) both; }",
  ":root[data-reduced-motion] [data-menu-panel] { animation: nui-menu-fade var(--duration-fast) var(--ease-standard) both; }",
].join("\n");

/**
 * One tooltip bubble, as Miro draws it (ADR-0430): the `tooltip` fill, dark in both themes, with
 * `tooltip-foreground` words in `text-small` 14/20 at weight 400, `control-sm` 32 tall with
 * `space-1-5` by `space-2` padding at `radius-md` 8, key caps on `tooltip-inset`, its arrow in the
 * same fill toward the trigger, a triangle `space-2` 8 along the bubble's edge and `space-1-5` 6 out of
 * it, as Miro draws it (the kit's was an 8 by 8 square turned 45 degrees, 11 along the edge and 6
 * out), at `z-tooltip` over menus and popovers. A key cap in it sits at
 * `radius-sm` 6, padded `space-0-5` by `space-1-5` (2 by 6) with no edge, so it is 20 tall, the
 * bubble's line (ADR-0419 V47, #2064). Every tooltip reads it,
 * the rail's included; the kit's build draws it in `primary` at 13/500 with `space-3` padding.
 */
export const TOOLTIP_CSS: string = [
  ":root .nui-tooltip__bubble { --nui-kbd-bg: var(--tooltip-inset); --nui-kbd-border: transparent; --nui-kbd-fg: var(--tooltip-foreground); z-index: var(--z-tooltip); min-height: var(--control-sm); padding: var(--space-1-5) var(--space-2); border-radius: var(--radius-md); background: var(--tooltip); color: var(--tooltip-foreground); font-size: var(--text-small-size); line-height: var(--text-small-line); font-weight: 400; }",
  ":root .nui-tooltip__arrow { background: var(--tooltip); border-radius: 0; transform: none; }",
  ':root .nui-tooltip__bubble[data-side="right"] > .nui-tooltip__arrow { left: calc(var(--space-1-5) * -1); width: var(--space-1-5); height: var(--space-2); clip-path: polygon(100% 0, 100% 100%, 0 50%); }',
  ':root .nui-tooltip__bubble[data-side="left"] > .nui-tooltip__arrow { right: calc(var(--space-1-5) * -1); width: var(--space-1-5); height: var(--space-2); clip-path: polygon(0 0, 0 100%, 100% 50%); }',
  ':root .nui-tooltip__bubble[data-side="top"] > .nui-tooltip__arrow { bottom: calc(var(--space-1-5) * -1); width: var(--space-2); height: var(--space-1-5); clip-path: polygon(0 0, 100% 0, 50% 100%); }',
  ':root .nui-tooltip__bubble[data-side="bottom"] > .nui-tooltip__arrow { top: calc(var(--space-1-5) * -1); width: var(--space-2); height: var(--space-1-5); clip-path: polygon(50% 0, 0 100%, 100% 100%); }',
  ":root .nui-tooltip__bubble .nui-kbd__key { height: auto; padding: var(--space-0-5) var(--space-1-5); border-width: 0; border-radius: var(--radius-sm); }",
].join("\n");

/**
 * A rail flyout enters from the rail and leaves toward it (design specification 4.3.2 motion):
 * opacity from 0, `scale-menu-enter` and `space-1` of travel over `duration-slow` on
 * `ease-out-expo`, and out over `duration-swap` on `ease-exit` while the rail holds the closing
 * flyout (`data-flyout-closing`), which takes no press. Reduced motion, the motion policy's mark on
 * the root (ADR-0412), fades it in over `duration-fast` and the rail takes it away at once. The Pen
 * flyout's strip (`data-pen-strip`, ADR-0469) moves the same way. A swatch's color-name bubble waits
 * `duration-tooltip-delay` on hover and fades in over `duration-fast`.
 */
export const FLYOUT_MOTION_CSS: string = [
  "@keyframes nui-flyout-enter { from { opacity: 0; transform: translateX(calc(var(--space-1) * -1)) scale(var(--scale-menu-enter)); } }",
  "@keyframes nui-flyout-exit { to { opacity: 0; transform: translateX(calc(var(--space-1) * -1)) scale(var(--scale-menu-enter)); } }",
  "@keyframes nui-flyout-fade { from { opacity: 0; } }",
  ":root [data-tool-rail][data-flyout-closing] :is(.nui-tool-flyout, [data-pen-strip]) { pointer-events: none; }",
  ":root:not([data-reduced-motion]) [data-tool-rail] :is(.nui-tool-flyout, [data-pen-strip]) { transform-origin: left top; animation: nui-flyout-enter var(--duration-slow) var(--ease-out-expo) both; }",
  ":root:not([data-reduced-motion]) [data-tool-rail][data-flyout-closing] :is(.nui-tool-flyout, [data-pen-strip]) { animation: nui-flyout-exit var(--duration-swap) var(--ease-exit) both; }",
  ":root[data-reduced-motion] [data-tool-rail] :is(.nui-tool-flyout, [data-pen-strip]) { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "@keyframes nui-swatch-tip-in { from { opacity: 0; } }",
  ":root .nui-tool-flyout__swatch-cell:hover > .nui-tool-flyout__swatch-tip { visibility: visible; animation: nui-swatch-tip-in var(--duration-fast) var(--ease-standard) var(--duration-tooltip-delay) both; }",
  ":root .nui-tool-flyout__swatch-cell:focus-visible > .nui-tool-flyout__swatch-tip { visibility: visible; animation: nui-swatch-tip-in var(--duration-fast) var(--ease-standard) both; }",
  ":root[data-reduced-motion] .nui-tool-flyout__swatch-cell:is(:hover, :focus-visible) > .nui-tool-flyout__swatch-tip { animation-duration: 0s; }",
].join("\n");

/**
 * The rail's armed tool as one indicator that slides (design specification 4.3.2, fiveStars 02):
 * the tools island draws a single `selection-soft` ground of `island-control` at
 * `radius-island-item` as its own `::before`, under every glyph, at the armed button's place,
 * which the rail writes as `--nui-armed-top` and `--nui-armed-left`. The armed button keeps its
 * glyph in `selection` and drops its own fill, so two fills never cross fade; the ground moves
 * over `duration-base` on `ease-standard`, and jumps under reduced motion. The rail's own boxes
 * take no press (#1789): the 8 px between its islands and their rounded corners reach the board,
 * and only the islands, the flyout and what the rail's wrapper holds take one.
 */
export const ARMED_INDICATOR_CSS: string = [
  ":root [data-tool-rail], :root [data-tool-rail] .nui-tool-rail { pointer-events: none; }",
  ":root [data-tool-rail] > :not(.nui-tool-rail), :root [data-tool-rail] .nui-tool-rail > * { pointer-events: auto; }",
  ":root [data-tool-rail] .nui-tool-rail__tools { position: relative; }",
  ":root [data-tool-rail] .nui-tool-rail__tools .nui-toolbar-button { position: relative; z-index: 1; }",
  ':root [data-tool-rail] .nui-tool-rail__tools .nui-toolbar-button[data-state="active"]:not(:hover) { background: transparent; }',
  ':root [data-tool-rail] .nui-tool-rail__tools:has(.nui-toolbar-button[data-state="active"])::before { content: ""; position: absolute; z-index: 0; top: var(--nui-armed-top, var(--island-padding)); left: var(--nui-armed-left, var(--island-padding)); width: var(--island-control); height: var(--island-control); border-radius: var(--radius-island-item); background: var(--nui-toolbar-active-bg, var(--selection-soft)); pointer-events: none; }',
  "@media (prefers-reduced-motion: no-preference) {",
  "  :root [data-tool-rail] .nui-tool-rail__tools::before { transition: top var(--duration-base) var(--ease-standard), left var(--duration-base) var(--ease-standard); }",
  "}",
].join("\n");

/**
 * The find bar's motion (design specification 4.3.5): it enters from the board's top edge, rising
 * `space-2` into place with opacity over `duration-base` on `ease-out-strong`, and leaves upward
 * over `duration-swap` on `ease-exit`, taking no press as it goes (the app holds it for that beat
 * and marks it `data-find-leaving`). The island inside the section moves, never the section, which
 * the layout centers with its own transform. Under reduced motion it fades in over `duration-fast`
 * and is gone at once.
 */
export const FIND_MOTION_CSS: string = [
  "@keyframes nui-find-enter { from { opacity: 0; transform: translateY(calc(var(--space-2) * -1)); } }",
  "@keyframes nui-find-exit { to { opacity: 0; transform: translateY(calc(var(--space-2) * -1)); } }",
  ':root:not([data-reduced-motion]) [data-find-bar] > [data-measure="find-bar"] { animation: nui-find-enter var(--duration-base) var(--ease-out-strong) both; }',
  ':root:not([data-reduced-motion]) [data-find-bar][data-find-leaving] > [data-measure="find-bar"] { animation: nui-find-exit var(--duration-swap) var(--ease-exit) both; pointer-events: none; }',
  ':root[data-reduced-motion] [data-find-bar] > [data-measure="find-bar"] { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }',
].join("\n");

/**
 * The minimap's motion (design specification 4.3.4): it opens from the zoom card's top edge, from
 * opacity 0 at `scale-menu-enter` over `duration-base` on `ease-out-strong`, and leaves toward the
 * card over `duration-swap` on `ease-exit`, taking no press as it goes (the app marks the map it
 * holds for that beat `data-minimap-leaving`). Under reduced motion it fades in over
 * `duration-fast` and is gone at once.
 */
export const MINIMAP_MOTION_CSS: string = [
  "@keyframes nui-minimap-enter { from { opacity: 0; transform: scale(var(--scale-menu-enter)); } }",
  "@keyframes nui-minimap-exit { to { opacity: 0; transform: scale(var(--scale-menu-enter)); } }",
  ":root:not([data-reduced-motion]) .nui-zoom-control__map .nui-minimap { transform-origin: bottom center; animation: nui-minimap-enter var(--duration-base) var(--ease-out-strong) both; }",
  ":root:not([data-reduced-motion]) .nui-zoom-control__map [data-minimap-leaving] .nui-minimap { animation: nui-minimap-exit var(--duration-swap) var(--ease-exit) both; pointer-events: none; }",
  ":root[data-reduced-motion] .nui-zoom-control__map .nui-minimap { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
].join("\n");

/**
 * The minimap and the find bar as the visual pass measures them against Miro (ADR-0419, #1799):
 * the minimap's viewport is a quiet 1 px `foreground` line at 60%, with no blue frame and no tint
 * (Miro draws a dark outline, V64), and the find bar is a 48 island like every other, its field
 * `island-control` 40 tall (V67): 4 + 40 + 4, with no edge of its own, since `shadow-float` draws
 * the island's edge inside it, as the toolbars do. The field's ring is the one outer ring
 * (`kitFocus.ts`).
 */
export const VISUAL_PASS_CSS: string = [
  ":root .nui-minimap__viewport { border: 1px solid color-mix(in srgb, var(--foreground) 60%, transparent); background: transparent; }",
  ":root .nui-find-bar { min-height: var(--island-size); padding: var(--island-padding); border-width: 0; }",
  ":root .nui-find-bar__field { height: var(--island-control); }",
].join("\n");

/**
 * Calm chrome type (ADR-0419, V76 to V78; Miro sets its chrome at 14): the labels of the rows a
 * person reads down (sidebar rows, list rows, the board switcher's and the command palette's) are
 * `text-small` 14/20 at weight 400 where the kit draws `text-body-medium` 15/20 at 500, and a
 * primary button's label is 14/20 at 600 in the kit's pill. Titles (a notice's, a toast's) keep
 * their weight; 500 stays for a label that names a group.
 */
export const CHROME_TYPE_CSS: string = [
  ":root :is(.nui-sidebar-item__label, .nui-list-row__title, .nui-board-switcher-list__name, .nui-command-palette__label).text-body-medium { font-size: var(--text-small-size); line-height: var(--text-small-line); font-weight: 400; }",
  ':root .nui-button[data-variant="default"]:is(.text-body-medium, .text-label) { font-size: var(--text-small-size); line-height: var(--text-small-line); font-weight: 600; }',
].join("\n");

/**
 * The islands at Miro's measured values (#1798, fiveStars 08): the minimap padded `island-padding`
 * with its map at `radius-island-item`, so its radii nest as the zoom card's do; the zoom level in
 * tabular `text-small` 14/20; and the style popover a grid of five `swatch-lg` circles `space-2`
 * apart inside `space-3` padding (216 wide), each with a 1 px `border` edge at rest.
 */
export const ISLAND_DETAILS_CSS: string = [
  ":root .nui-minimap { padding: var(--island-padding); }",
  ":root .nui-minimap .nui-minimap__map { border-radius: var(--radius-island-item); }",
  ":root .nui-zoom-control .nui-zoom-control__level { font: var(--text-small) var(--font-sans); font-variant-numeric: tabular-nums; }",
  ":root .nui-style-popover { width: calc(var(--swatch-lg) * 5 + var(--space-2) * 4 + var(--space-3) * 2); padding: var(--space-3); }",
  ":root .nui-style-popover .nui-style-popover__grid { grid-template-columns: repeat(5, var(--swatch-lg)); gap: var(--space-2); }",
  ":root .nui-style-popover .nui-style-popover__scroll { max-height: calc(var(--swatch-lg) * 6 + var(--space-2) * 5 + var(--space-1) * 2); }",
  ':root .nui-style-popover__swatch:not(:hover):not([data-none="true"]) { box-shadow: inset 0 0 0 1px var(--border); }',
].join("\n");

/**
 * The More tools panel at Miro's shape (fiveStars 07): the shell at `radius-island` with
 * `flyout-padding`, `tools-panel-width` 450 wide (Miro's, parity/rail/moreTools.md); rows 48 tall
 * (a `control-sm` 32 tile and `space-2` padding) at `radius-md` 8, with `space-3` between the tile
 * and the words; the tile `control-sm` 32 at `radius-md` with a 1 px `border` edge and an 18 glyph;
 * the pin toggle `space-6` 24 at the row's end, shown on hover and focus and kept on a pinned row;
 * a row's title at weight 600 (Miro's 14/600), which the `text-small` class, written outside any
 * layer, would otherwise hold at 400 over a utility's `font-semibold`. It enters from the rail over `duration-slow` on `ease-out-expo`, and fades in under reduced
 * motion.
 */
export const TOOLS_PANEL_CSS: string = [
  ":root [data-tools-panel] .nui-tools-panel { border-radius: var(--radius-island); padding: var(--flyout-padding); }",
  ":root .nui-tools-row { display: flex; align-items: center; border-radius: var(--radius-md); }",
  ":root .nui-tools-row:hover, :root .nui-tools-row:focus-within { background: var(--accent); }",
  ":root .nui-tools-row__pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: var(--space-3); padding: var(--space-2); border: 0; border-radius: var(--radius-md); background: transparent; color: inherit; font: inherit; text-align: start; cursor: pointer; }",
  ":root .nui-tools-row__pick:focus-visible { outline: var(--focus-ring-width) solid var(--ring); outline-offset: calc(var(--focus-ring-gap) * -1); }",
  ":root .nui-tools-row__pick:active { background: var(--accent-pressed); }",
  ":root .nui-tools-row__title { font-weight: 600; }",
  ":root .nui-tools-row__tile { display: inline-flex; flex: none; align-items: center; justify-content: center; width: var(--control-sm); height: var(--control-sm); border: 1px solid var(--border); border-radius: var(--radius-md); background: transparent; }",
  ":root .nui-tools-row__pin { --nui-hit: var(--space-6); width: var(--space-6); height: var(--space-6); margin-inline-end: var(--space-2); opacity: 0; }",
  ':root .nui-tools-row:hover .nui-tools-row__pin, :root .nui-tools-row:focus-within .nui-tools-row__pin, :root .nui-tools-row__pin[aria-pressed="true"] { opacity: 1; }',
  "@keyframes nui-tools-panel-enter { from { opacity: 0; transform: translateX(calc(var(--space-1) * -1)) scale(var(--scale-menu-enter)); } }",
  "@keyframes nui-tools-panel-leave { to { opacity: 0; transform: translateX(calc(var(--space-1) * -1)) scale(var(--scale-menu-enter)); } }",
  "@media (prefers-reduced-motion: no-preference) {",
  "  :root [data-tools-panel] { transform-origin: left top; animation: nui-tools-panel-enter var(--duration-slow) var(--ease-out-expo) both; }",
  "  :root [data-tools-panel][data-menu-closing] { animation: nui-tools-panel-leave var(--duration-swap) var(--ease-exit) both; pointer-events: none; }",
  "}",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root [data-tools-panel] { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "}",
].join("\n");

/**
 * The More tools panel's "On the rail" list (ADR-0465), after the panel's own rows: a `space-6`
 * 24 grip at the row's start, the held row lifted on `accent-pressed` with `shadow-float`, the
 * dragged row dimmed to `opacity-dimmed`, and the insertion line in the selection blue (the
 * system highlight under forced colors).
 */
export const TOOLS_ORDER_CSS: string = [
  ":root .nui-tools-row__grip { display: inline-flex; flex: none; align-items: center; justify-content: center; width: var(--space-6); height: var(--space-6); padding: 0; border: 0; border-radius: var(--radius-md); background: transparent; color: var(--muted-foreground); cursor: grab; }",
  ":root .nui-tools-row__grip:hover { background: var(--accent); color: var(--foreground); }",
  ":root .nui-tools-row__grip:focus-visible { outline: var(--focus-ring-width) solid var(--ring); outline-offset: calc(var(--focus-ring-gap) * -1); }",
  ':root .nui-tools-row__grip:active, :root .nui-tools-row__grip[aria-pressed="true"] { background: var(--accent-pressed); color: var(--foreground); cursor: grabbing; }',
  ":root [data-tool-order-row] [data-tool-order-label] { cursor: default; }",
  ":root [data-tool-order-row][data-held] { background: var(--accent-pressed); box-shadow: var(--shadow-float); }",
  ":root [data-tool-order-row][data-dragging] { opacity: var(--opacity-dimmed); }",
  "@media (forced-colors: active) {",
  "  :root [data-tools-insertion] { background: Highlight; forced-color-adjust: none; }",
  "  :root [data-tool-order-row][data-held] { outline: var(--focus-ring-width) solid Highlight; }",
  "}",
].join("\n");

/**
 * The board island's path (ADR-0462, which moves ADR-0416's board part out of the title bar): one
 * ghost button, `control-lg` 40 (`island-control`), padded `space-3` at its start and `space-2` at
 * its end, in `text-small` at 500, the project muted and shortened first, the separator and the
 * 16 chevron `space-1` apart, the whole path cut with an ellipsis at 320 (80 base steps); then
 * the board menu `space-1` after it. The separator mirrors right to left.
 */
export const BOARD_TITLE_CSS: string = [
  ":root .nui-board-title { display: flex; align-items: center; gap: var(--space-1); min-width: 0; }",
  ":root .nui-board-title__name { min-width: 0; max-width: calc(var(--space-unit) * 80); gap: var(--space-1); padding-inline: var(--space-3) var(--space-2); font-size: var(--text-small-size); line-height: var(--text-small-line); font-weight: 500; border-radius: var(--radius-island-item); }",
  ":root .nui-board-title__back, :root .nui-board-title__menu { border-radius: var(--radius-island-item); }",
  ":root .nui-board-title__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
  ":root .nui-board-title__project { flex: 0 1 auto; min-width: 0; max-width: calc(var(--space-unit) * 32); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted-foreground); font-weight: 400; }",
  ":root .nui-board-title__sep { flex: none; color: var(--muted-foreground); }",
  ":root .nui-board-title__sep:dir(rtl) { transform: scaleX(-1); }",
  ":root .nui-board-title__name .nui-button__icon { width: var(--icon-sm); height: var(--icon-sm); }",
  ":root .nui-board-title__working { display: inline-flex; flex: none; }",
  ":root .nui-board-title__menu .nui-button__icon { width: var(--icon-sm); height: var(--icon-sm); }",
].join("\n");

/**
 * A checkbox beside a label is drawn `icon-md` 18 in a row 20 high, under the 24 px target
 * (`hit-target-min`, WCAG 2.5.8): the kit grows only an unlabeled one (`nui-hit`). The labeled
 * box extends itself to the target with the same centered `::before`, which takes the box's own
 * presses (#3071). Rows stand `space-4` apart, so the 3 px each way never meets the next row's.
 */
export const CHECKBOX_TARGET_CSS: string = [
  ":root .nui-checkbox[data-labeled] .nui-checkbox__box { position: relative; }",
  ':root .nui-checkbox[data-labeled] .nui-checkbox__box::before { content: ""; position: absolute; inset: min(0px, calc((100% - var(--hit-target-min)) / 2)); }',
].join("\n");

/**
 * A card dragged out of a dialog onto the board (design specification 4.22, #3431): while the drag
 * holds the page's `data-panel-drag` mark the dialog and its scrim fade out over `duration-fast`
 * and take no press, so the board is under the ghost and the drop lands on it; the mark goes with
 * the drag, and the dialog is where it was. Reduced motion, the motion policy's mark on the root
 * (ADR-0412), hides it at once.
 */
export const PANEL_DRAG_CSS: string = [
  ":root[data-panel-drag] .nui-overlay:has(.nui-dialog) { opacity: 0; pointer-events: none; }",
  ":root:not([data-reduced-motion])[data-panel-drag] .nui-overlay:has(.nui-dialog) { transition: opacity var(--duration-fast) var(--ease-standard); }",
].join("\n");

/**
 * The docked panels' one shell (design specification §4.7, #1711): at the end edge
 * `chrome-inset` in, from under the people bar (`chrome-inset` + `control-xl` + `chrome-gap`), on
 * the floating material at `radius-island`; the header `control-xl` 48 with the title
 * `space-4` from the start and the controls `space-1` apart ending `space-2` from the end; the
 * views `space-4` inline and `space-2` below; row lists `space-2` inline. It slides in from its
 * edge over `duration-base` on `ease-in-out-sharp` and leaves over `duration-swap` on
 * `ease-exit`; one taking another's place cross fades with `blur-swap` over `duration-swap`.
 * Under reduced motion it fades in over `duration-fast` and is gone at once.
 */
export const DOCKED_PANEL_CSS: string = [
  ":root .nui-docked-panel { position: absolute; z-index: var(--z-panel); inset-inline-end: var(--chrome-inset); top: calc(var(--chrome-inset) + var(--control-xl) + var(--chrome-gap)); display: flex; flex-direction: column; pointer-events: auto; }",
  ":root [data-board-side-panel] > .nui-side-panel { flex: 1; min-height: 0; border-radius: var(--radius-island); }",
  ":root .nui-docked-panel__shell { display: flex; flex: 1; min-height: 0; flex-direction: column; overflow: hidden; border-radius: var(--radius-island); }",
  ":root .nui-docked-panel__header { display: flex; flex: none; align-items: center; gap: var(--space-1); height: var(--control-xl); padding-inline: var(--space-4) var(--space-2); }",
  ":root .nui-docked-panel__title { display: flex; flex: 1; min-width: 0; align-items: center; gap: var(--space-2); margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
  ":root .nui-docked-panel__views { flex: none; padding: 0 var(--space-4) var(--space-2); }",
  ":root .nui-docked-panel__body { display: flex; flex: 1; min-height: 0; flex-direction: column; gap: var(--space-2); padding: 0 var(--space-2) var(--space-2); }",
  "@keyframes nui-docked-panel-enter { from { opacity: 0; transform: translateX(calc(100% + var(--chrome-inset))); } }",
  "@keyframes nui-docked-panel-leave { to { opacity: 0; transform: translateX(calc(100% + var(--chrome-inset))); } }",
  "@keyframes nui-docked-panel-enter-rtl { from { opacity: 0; transform: translateX(calc(-100% - var(--chrome-inset))); } }",
  "@keyframes nui-docked-panel-leave-rtl { to { opacity: 0; transform: translateX(calc(-100% - var(--chrome-inset))); } }",
  "@keyframes nui-docked-panel-swap { from { opacity: 0; filter: blur(var(--blur-swap)); } }",
  "@media (prefers-reduced-motion: no-preference) {",
  '  :root .nui-docked-panel[data-enter="slide"] { animation: nui-docked-panel-enter var(--duration-base) var(--ease-in-out-sharp) both; }',
  '  :root .nui-docked-panel[data-enter="swap"] .nui-docked-panel__shell > * { animation: nui-docked-panel-swap var(--duration-swap) var(--ease-standard) both; }',
  "  :root .nui-docked-panel[data-menu-closing] { animation: nui-docked-panel-leave var(--duration-swap) var(--ease-exit) both; }",
  '  :root .nui-docked-panel[data-enter="slide"]:dir(rtl) { animation-name: nui-docked-panel-enter-rtl; }',
  "  :root .nui-docked-panel[data-menu-closing]:dir(rtl) { animation-name: nui-docked-panel-leave-rtl; }",
  "}",
  "@media (prefers-reduced-motion: reduce) {",
  '  :root .nui-docked-panel[data-enter="slide"] { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }',
  "}",
].join("\n");

/**
 * The keyboard shortcuts sheet's motion (design specification 4.9 and 4.20.3, #1736): the sheet
 * slides in from the board's bottom edge, which it is docked to, over `duration-base` on
 * `ease-in-out-sharp`, and leaves toward it over `duration-swap` on `ease-exit` while the page
 * holds it closing (`data-closing`, `useFlyoutExit`), taking no press. Reduced motion, the motion
 * policy's mark on the root (ADR-0412), fades it in over `duration-fast` and the page takes it
 * away at once.
 */
export const SHORTCUTS_SHEET_CSS: string = [
  "@keyframes nui-shortcuts-sheet-enter { from { opacity: 0; transform: translateY(calc(100% + var(--chrome-inset))); } }",
  "@keyframes nui-shortcuts-sheet-leave { to { opacity: 0; transform: translateY(calc(100% + var(--chrome-inset))); } }",
  ":root [data-shortcuts-sheet][data-closing] { pointer-events: none; }",
  ":root:not([data-reduced-motion]) [data-shortcuts-sheet] { animation: nui-shortcuts-sheet-enter var(--duration-base) var(--ease-in-out-sharp) both; }",
  ":root:not([data-reduced-motion]) [data-shortcuts-sheet][data-closing] { animation: nui-shortcuts-sheet-leave var(--duration-swap) var(--ease-exit) both; }",
  ":root[data-reduced-motion] [data-shortcuts-sheet] { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
].join("\n");

/**
 * Comment pins and their cards (#1804, comment.md sections 2, 3 and 11): the pin `comment-pin-size` 28 at
 * every zoom, `radius-full` with its bottom start corner square, in `text-caption` at 600:
 * `selection` with `selection-foreground` while unread, `card` with `muted-foreground` once read,
 * `muted` once resolved, a dashed `border` for a draft, the ring on focus and `selection` on hover;
 * the reply count a chip `block-chip-height` 20 tall in `text-mono-small` at the top end and the agent mark
 * `icon-xs` 14 at the bottom end. The card is `comment-card-width` 320, at most
 * `comment-card-max-height` 360, on the raised floating material at `radius-island`, `chrome-gap`
 * beside the pin and joined to it by a 1 px `border` leader; the composer and the delete question
 * at `radius-island-item`. The card enters from its pin (opacity and `scale-menu-enter`, over
 * `duration-base` on `ease-out-strong`) and leaves over `duration-swap` on `ease-exit`; a message
 * that arrives fades and rises `space-1` over `duration-base`. Reduced motion fades only. Where pins
 * close together are shown as one (#2926, ADR-0519) a pin that stands for others carries their number
 * in a chip outside its top start corner, `block-chip-height` 20 tall in `text-mono-small` on `card`, and a note at the
 * layer's foot says so: a `radius-full` chip on `card` with `shadow-card`, `muted-foreground`, centered
 * `chrome-gap` above the bottom with no physical offset, painted under the pins, taking no pointer, entering
 * over `duration-base` on `ease-out-strong` and leaving over `duration-swap` on `ease-exit`, and only fading
 * under reduced motion (`data-reduced-motion`, the app's one policy).
 */
export const COMMENT_PIN_CSS: string = [
  ":root .nui-comment-pin { position: absolute; transform: translateY(-100%); width: var(--comment-pin-size); height: var(--comment-pin-size); padding: 0; border: 1px solid var(--border); border-radius: var(--radius-full); border-end-start-radius: 0; background: var(--card); color: var(--muted-foreground); font-weight: 600; box-shadow: var(--shadow-card); cursor: pointer; touch-action: none; pointer-events: auto; transition: border-color var(--duration-fast) var(--ease-standard); }",
  ':root .nui-comment-pin[data-comment-state="unread"] { border-color: var(--selection); background: var(--selection); color: var(--selection-foreground); }',
  ':root .nui-comment-pin[data-comment-state="resolved"] { background: var(--muted); color: var(--muted-foreground); }',
  ':root .nui-comment-pin[data-comment-state="draft"] { border-style: dashed; }',
  ":root .nui-comment-pin:hover { border-color: var(--selection); }",
  ':root .nui-comment-pin:is(:active, [data-key-press="true"]) { scale: var(--scale-pressed); }',
  ":root .nui-comment-pin:focus-visible { outline: var(--focus-ring-width) solid var(--ring); outline-offset: var(--focus-ring-gap); }",
  ":root .nui-comment-replies { position: absolute; inset-block-start: calc(var(--space-1-5) * -1); inset-inline-end: calc(var(--space-2) * -1); display: grid; place-items: center; min-width: var(--block-chip-height); height: var(--block-chip-height); padding-inline: var(--space-1); border-radius: var(--radius-full); background: var(--foreground); color: var(--background); }",
  ":root .nui-comment-agent { position: absolute; inset-block-end: calc(var(--space-1-5) * -1); inset-inline-end: calc(var(--space-1-5) * -1); display: grid; place-items: center; width: var(--icon-xs); height: var(--icon-xs); border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--card); color: var(--foreground); }",
  ":root .nui-comment-agent .nui-icon { width: var(--icon-xs); height: var(--icon-xs); }",
  // The card sits on the physical side of its pin that has room (the pin is placed from the canvas's
  // top left, and the side is chosen from the screen), so its offsets are physical: a logical offset
  // would hang the card over the pin and off the screen in a right to left page.
  ":root .nui-comment-card-place { position: absolute; z-index: var(--z-raised); width: var(--comment-card-width); pointer-events: auto; }",
  ':root .nui-comment-card-place[data-side="right"] { left: calc(var(--comment-pin-size) + var(--chrome-gap)); transform-origin: left top; }',
  ':root .nui-comment-card-place[data-side="left"] { right: var(--chrome-gap); transform-origin: right top; }',
  ':root .nui-comment-card-place[data-vertical="below"] { inset-block-start: calc(var(--comment-pin-size) * -1); }',
  ':root .nui-comment-card-place[data-vertical="above"] { inset-block-end: 0; }',
  ":root .nui-comment-leader { position: absolute; width: var(--chrome-gap); height: 1px; background: var(--border); }",
  ':root .nui-comment-card-place[data-side="right"] .nui-comment-leader { left: calc(var(--chrome-gap) * -1); }',
  ':root .nui-comment-card-place[data-side="left"] .nui-comment-leader { right: calc(var(--chrome-gap) * -1); }',
  ':root .nui-comment-card-place[data-vertical="below"] .nui-comment-leader { inset-block-start: calc(var(--comment-pin-size) / 2); }',
  ':root .nui-comment-card-place[data-vertical="above"] .nui-comment-leader { inset-block-end: calc(var(--comment-pin-size) / 2); }',
  ":root .nui-comment-card { display: flex; max-height: var(--comment-card-max-height); flex-direction: column; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-island); }",
  ":root .nui-comment-composer { width: 100%; resize: none; padding: var(--space-2); border: 1px solid var(--border); border-radius: var(--radius-island-item); background: var(--card); color: inherit; }",
  ":root .nui-comment-composer:focus-visible { outline: var(--focus-ring-width) solid var(--ring); outline-offset: var(--focus-ring-gap); }",
  ":root .nui-comment-confirm { padding: var(--space-2); border: 1px solid var(--border); border-radius: var(--radius-island-item); }",
  ":root .nui-comments-badge { position: absolute; inset-block-start: calc(var(--space-1) * -1); inset-inline-end: calc(var(--space-1) * -1); min-width: var(--space-4); padding-inline: var(--space-1); border-radius: var(--radius-full); background: var(--selection); color: var(--selection-foreground); text-align: center; pointer-events: none; }",
  // The note that says pins close together are shown as one (#2926): a chip at the layer's foot, painted
  // under the pins and taking no pointer. It is centered without a physical offset, so a right to left
  // page centers it too.
  ":root .nui-comment-thinned { position: absolute; inset-inline: var(--chrome-gap); inset-block-end: var(--chrome-gap); margin-inline: auto; width: fit-content; max-width: calc(100% - var(--chrome-gap) * 2); padding: var(--space-1-5) var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--card); color: var(--muted-foreground); box-shadow: var(--shadow-card); pointer-events: none; }",
  // A pin that stands for others carries their number in a chip outside its top start corner (the
  // reply chip's size and the card's ground), clear of the initials, so it is told from a pin that
  // stands alone. It is on the pin's button, which names the pin.
  ":root .nui-comment-pin[data-comment-stands]::after { content: attr(data-comment-stands); position: absolute; inset-block-start: calc(var(--block-chip-height) / -2); inset-inline-end: calc(100% - var(--space-2)); display: grid; place-items: center; min-width: var(--block-chip-height); height: var(--block-chip-height); padding-inline: var(--space-1); border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--card); color: var(--foreground); font-family: var(--font-mono); font-size: var(--text-mono-small-size); line-height: var(--text-mono-small-line); font-weight: 600; pointer-events: none; }",
  "@keyframes nui-comment-note-enter { from { opacity: 0; translate: 0 var(--space-1); } }",
  "@keyframes nui-comment-note-leave { to { opacity: 0; } }",
  ":root:not([data-reduced-motion]) .nui-comment-thinned { animation: nui-comment-note-enter var(--duration-base) var(--ease-out-strong) both; }",
  ":root:not([data-reduced-motion]) .nui-comment-thinned[data-leaving] { animation: nui-comment-note-leave var(--duration-swap) var(--ease-exit) both; }",
  ":root[data-reduced-motion] .nui-comment-thinned { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "@keyframes nui-comment-card-enter { from { opacity: 0; scale: var(--scale-menu-enter); } }",
  "@keyframes nui-comment-card-leave { to { opacity: 0; scale: var(--scale-menu-enter); } }",
  "@keyframes nui-comment-message-rise { from { opacity: 0; translate: 0 var(--space-1); } }",
  "@media (prefers-reduced-motion: no-preference) {",
  "  :root .nui-comment-card-place { animation: nui-comment-card-enter var(--duration-base) var(--ease-out-strong) both; }",
  "  :root .nui-comment-card-place[data-leaving] { animation: nui-comment-card-leave var(--duration-swap) var(--ease-exit) both; pointer-events: none; }",
  "  :root .nui-comment-card [data-comment-message][data-new] { animation: nui-comment-message-rise var(--duration-base) var(--ease-out-strong) both; }",
  "}",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root .nui-comment-card-place { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "}",
].join("\n");

/**
 * Toasts and banners in their lanes (design specification §4.10, #1714). Toasts: one stack at the
 * bottom center of the board, `chrome-inset` above the board's bottom (the window's when no board is
 * on show; `--toast-room-*`, toastRoom.ts), newest at the bottom, `chrome-gap`
 * apart, three at most (a fourth hides the oldest), each `toast-width` at `radius-island`, rising
 * `space-4` from the bottom edge over `duration-base` on `ease-out-strong` and leaving down `space-2`
 * over `duration-swap` on `ease-exit` (a copy held one beat, toastMotion.ts). Banners: one lane under
 * the top islands, `chrome-inset` + `control-xl` + `chrome-gap` from the board's top (under the
 * title bar's `chrome-gap` on other screens), centered and at most `palette-width`, newest at the
 * top, `chrome-gap` apart, each entering `space-2` from the top over `duration-base` on
 * `ease-out-strong` and fading out over `duration-swap` on `ease-exit`. Reduced motion fades only.
 */
export const TOAST_AND_BANNER_CSS: string = [
  ":root .nui-toast-stack { position: fixed; left: var(--toast-room-left, 0px); right: var(--toast-room-right, 0px); bottom: max(calc(var(--toast-room-floor, 0px) + var(--chrome-inset)), var(--toast-clear, 0px)); z-index: var(--z-toast); display: flex; flex-direction: column; align-items: center; gap: var(--chrome-gap); pointer-events: none; }",
  ":root .nui-toast-stack:empty { display: none; }",
  ":root .nui-toast-slot { max-width: min(var(--toast-width), calc(100% - var(--chrome-inset) * 2)); pointer-events: auto; }",
  ":root .nui-toast-slot:nth-last-child(n + 4) { display: none; }",
  ":root .nui-toast-slot .nui-toast { border-radius: var(--radius-island); }",
  ":root .nui-banner-lane { position: absolute; top: calc(var(--chrome-inset) + var(--control-xl) + var(--chrome-gap)); z-index: var(--z-panel); display: flex; flex-direction: column-reverse; align-items: center; gap: var(--chrome-gap); pointer-events: none; }",
  ':root .nui-banner-lane[data-banner-lane="window"] { position: fixed; inset-inline: var(--chrome-inset); top: calc(var(--topbar-height) + var(--chrome-gap)); z-index: var(--z-overlay); }',
  ":root .nui-banner-lane:empty { display: none; }",
  ":root .nui-banner-slot { min-width: 0; max-width: min(var(--palette-width), 100%); pointer-events: auto; }",
  ":root .nui-banner-pill { max-width: min(var(--palette-width), 100%); }",
  ":root .nui-banner-slot .nui-banner { min-height: var(--control-xl); border-radius: var(--radius-island); }",
  ":root .nui-banner-fade { transition: opacity var(--duration-swap) var(--ease-exit); }",
  ":root .nui-banner-fade[data-leaving] { opacity: 0; }",
  "@keyframes nui-toast-rise { from { opacity: 0; translate: 0 var(--space-4); } }",
  "@keyframes nui-toast-leave { to { opacity: 0; translate: 0 var(--space-2); } }",
  "@keyframes nui-banner-drop { from { opacity: 0; translate: 0 calc(var(--space-2) * -1); } }",
  "@media (prefers-reduced-motion: no-preference) {",
  "  :root .nui-toast-slot { animation: nui-toast-rise var(--duration-base) var(--ease-out-strong) both; }",
  "  :root .nui-toast-slot[data-menu-closing] { animation: nui-toast-leave var(--duration-swap) var(--ease-exit) both; pointer-events: none; }",
  "  :root .nui-banner-slot { animation: nui-banner-drop var(--duration-base) var(--ease-out-strong) both; }",
  "}",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root :is(.nui-toast-slot, .nui-banner-slot) { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "  :root .nui-banner-fade { transition: none; }",
  "}",
].join("\n");

/**
 * The command palette over one scrim at one top (design specification §4.8,
 * #1712): `overlay-top` 96 from the window's top (centered on a window under 600 tall), the scrim
 * `scrim` with `blur-scrim`, and the card solid `card` at `radius-2xl` with `shadow-overlay`; the
 * palette `palette-width`. The scrim
 * fades in over `duration-base` on `ease-standard`, the card rises `space-2` from
 * `scale-dialog-enter` over `duration-base` on `ease-out-strong`, both leave over `duration-swap`
 * on `ease-exit` (`data-menu-closing`, menuExit.ts), and a new kind of result cross fades with
 * `blur-swap`. Reduced motion fades only. The palette's detail line (`nui-command-palette__detail`,
 * #1777) draws the chosen row's words whole under the list in `text-caption` muted, `space-2`
 * above and below and `row-padding-x` in, over a `border` rule, wrapping to at most
 * six `text-caption-line` lines, those and the padding and rule together, before it scrolls; a row's own hint stays one clipped line. The words of
 * every listed row share one grid cell, the chosen row's shown, so the card keeps its height.
 */
export const OVERLAY_CSS: string = [
  ":root .nui-overlay-backdrop { position: fixed; inset: 0; z-index: var(--z-overlay); display: flex; align-items: flex-start; justify-content: center; padding: var(--overlay-top) var(--space-4) var(--space-4); background: var(--scrim); backdrop-filter: blur(var(--blur-scrim)); }",
  // A media query reads no custom property: 37.5rem is `launcher-height` 600 at the root's 16.
  "@media (max-height: 37.499rem) { :root .nui-overlay-backdrop { align-items: center; padding-top: var(--space-4); } }",
  ":root .nui-overlay-card { max-width: 100%; max-height: calc(100vh - var(--overlay-top) - var(--space-4)); border-radius: var(--radius-2xl); background: var(--card); box-shadow: var(--shadow-overlay); }",
  // The palette's detail line: the chosen row's words whole, under the list, since a row's hint is
  // one clipped line (and gone under 480). Muted caption text on the card, `row-padding-x` in from
  // the sides, wrapping and never cut, to at most six `text-caption-line` lines (its padding and rule
  // on top of them) before it scrolls. The
  // words of every listed row sit in one grid cell and only the chosen row's show, so the line is
  // as tall as the tallest and the card does not move as the choice does.
  ":root .nui-command-palette__detail { display: grid; box-sizing: border-box; min-width: 0; max-height: calc(var(--text-caption-line) * 6 + var(--space-2) * 2 + 1px); overflow-y: auto; padding: var(--space-2) var(--row-padding-x); border-top: 1px solid var(--border); color: var(--muted-foreground); overflow-wrap: anywhere; unicode-bidi: isolate; }",
  ":root .nui-command-palette__detail-words { grid-area: 1 / 1; min-width: 0; visibility: hidden; }",
  ':root .nui-command-palette__detail-words[data-chosen="true"] { visibility: visible; }',
  "@keyframes nui-overlay-scrim-in { from { opacity: 0; } }",
  "@keyframes nui-overlay-card-in { from { opacity: 0; transform: translateY(var(--space-2)) scale(var(--scale-dialog-enter)); } }",
  "@keyframes nui-overlay-leave { to { opacity: 0; } }",
  "@keyframes nui-overlay-swap { from { opacity: 0; filter: blur(var(--blur-swap)); } }",
  "@media (prefers-reduced-motion: no-preference) {",
  "  :root .nui-overlay-backdrop { animation: nui-overlay-scrim-in var(--duration-base) var(--ease-standard) both; }",
  "  :root .nui-overlay-backdrop > .nui-overlay-card { animation: nui-overlay-card-in var(--duration-base) var(--ease-out-strong) both; }",
  "  :root .nui-overlay-backdrop[data-menu-closing] { animation: nui-overlay-leave var(--duration-swap) var(--ease-exit) both; }",
  "  :root .nui-overlay-card [data-overlay-results] > *, :root .nui-overlay-card [data-overlay-results]:not(.contents) { animation: nui-overlay-swap var(--duration-swap) var(--ease-standard) both; }",
  "}",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root :is(.nui-overlay-backdrop, .nui-overlay-backdrop > .nui-overlay-card) { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "}",
].join("\n");

/**
 * The title bar strip (ADR-0462): `topbar-height` 40 on the ground. Search is a field centered on
 * the window, `title-search-width` wide at most and never closer to either end than the caption
 * buttons' reserve, so it holds the middle at the narrowest window. The buttons a plugin adds sit
 * in `.nui-title-items`, `space-2` before Search's start edge, so they stay beside it at any
 * width, and never wider than the room between the mark and Search (they clip, never overlap, and a focus ring on the first or last button is kept whole by the padding, which the box grows past the bar by). The board is the kit's inset card under the strip, with the ground's `space-2` gutter and `radius-2xl` (ADR-0419's full
 * bleed gave way to it, ADR-0462, as ADR-0419 said it would with the side panel).
 */
export const TITLE_STRIP_CSS: string = [
  ":root .nui-title-search { position: absolute; inset-block: 0; inset-inline: 0; margin: auto; box-sizing: border-box; width: min(calc(var(--space-unit) * 70), calc(100% - (var(--titlebar-inset-end) + var(--space-2)) * 2)); }",
  ':root .nui-title-search > [data-component="search-trigger"] { width: 100%; }',
  ":root .nui-title-items { position: absolute; inset-block: calc(var(--space-unit) * 0 - var(--focus-ring-gap) - var(--focus-ring-width)); padding-inline: calc(var(--focus-ring-gap) + var(--focus-ring-width)); display: flex; align-items: center; gap: var(--space-2); box-sizing: border-box; overflow: clip; inset-inline-end: calc(50% + min(calc(var(--space-unit) * 35), calc(50% - var(--titlebar-inset-end) - var(--space-2))) + var(--space-2)); max-inline-size: max(calc(var(--space-unit) * 0), calc(50% - min(calc(var(--space-unit) * 35), calc(50% - var(--titlebar-inset-end) - var(--space-2))) - var(--space-2) - var(--chrome-inset) - var(--control-md) - var(--space-2))); }",
].join("\n");

/**
 * Every dialog as Miro draws its own (design specification §4.9, #1713, parity/dialogs.md): one of
 * three widths (`dialog-width-sm` 400, `-md` 520, `-lg` 600 with `data-dialog-width="lg"`),
 * `radius-dialog` 16, `dialog-padding-top` 32 over `dialog-padding` 40 on the sides and at the
 * bottom, the one soft `shadow-dialog`, the title in `text-dialog-title` 24/400 in the chrome face,
 * and a `control-lg` 40 close button `dialog-close-inset` 24 from the top and end corner. The
 * scrim behind a dialog or a sheet is `scrim-dialog` with no blur.
 */
export const DIALOG_CSS: string = [
  ":root .nui-overlay.nui-scrim:has(.nui-dialog, .nui-sheet)::before { background: var(--scrim-dialog); -webkit-backdrop-filter: none; backdrop-filter: none; }",
  // The workspace already starts under the title bar row, and the app makes it the overlay's
  // positioned ancestor (the narrow drawer needs that), so the scope's own `topbar-height` offset
  // would count the strip twice and leave the panel's top 40 undimmed (#3879).
  ':root .nui-workspace .nui-overlay[data-scope="workspace"]:not([data-position="fixed"]) { top: 0; }',
  ':root .nui-dialog[data-dialog-width="lg"] { --nui-dialog-width: var(--dialog-width-lg); }',
  ":root .nui-overlay .nui-dialog { border-radius: var(--radius-dialog); box-shadow: var(--shadow-dialog); }",
  ":root .nui-dialog .nui-dialog__header { padding: var(--dialog-padding-top) var(--dialog-padding) 0; }",
  ":root .nui-dialog .nui-dialog__header:has(> .nui-dialog__close) { padding-inline-end: calc(var(--dialog-close-inset) + var(--control-lg) + var(--space-2)); }",
  ":root .nui-dialog .nui-dialog__title { font-size: var(--text-dialog-title-size); line-height: var(--text-dialog-title-line); font-weight: var(--text-dialog-title-weight); letter-spacing: normal; }",
  ":root .nui-dialog .nui-dialog__close { position: absolute; inset-block-start: var(--dialog-close-inset); inset-inline-end: var(--dialog-close-inset); margin: 0; width: var(--control-lg); height: var(--control-lg); border-radius: var(--radius-square); }",
  ":root .nui-dialog .nui-dialog__body { padding-inline: var(--dialog-padding); }",
  ":root .nui-dialog .nui-dialog__footer { padding: var(--dialog-padding); padding-block-start: var(--space-6); }",
  ':root .nui-dialog[data-header="false"] .nui-dialog__body { padding-block-start: var(--dialog-padding-top); }',
  ':root .nui-dialog[data-footer="false"] .nui-dialog__body { padding-block-end: var(--dialog-padding); }',
  ':root .nui-dialog[data-body="false"][data-footer="false"] .nui-dialog__header { padding-block-end: var(--dialog-padding); }',
].join("\n");

/**
 * One row composers (ADR-0485, parity/composer.md): the comment composer beside its pin and the
 * chat at the cursor. A composer is a card with its actions inside it, never a bare field: one row
 * `composer-width` 340 wide and `composer-height` 48 tall at `radius-composer` 20 on the raised
 * floating material, its field on the canvas text face (`font-canvas`, `text-body`'s size) taking
 * the room, and its send, a `control-sm` 32 button at `radius-island-item`, at the end inside the
 * row, dimmed while the field is empty. It enters from where it was asked for (opacity and
 * `scale-menu-enter` over `duration-base` on `ease-out-strong`) and leaves over `duration-swap` on
 * `ease-exit`; under reduced motion it only fades.
 */
export const COMPOSER_CSS: string = [
  ":root .nui-composer { display: flex; align-items: center; gap: var(--space-2); box-sizing: border-box; width: var(--composer-width); min-height: var(--composer-height); padding: var(--space-2-5) var(--space-4); border-radius: var(--radius-composer); }",
  ":root .nui-composer__field { flex: 1 1 auto; min-width: 0; max-height: var(--comment-card-max-height); resize: none; padding: 0; border: 0; background: transparent; color: inherit; font-family: var(--font-canvas); field-sizing: content; outline: none; }",
  ":root .nui-comment-card-place:has(> .nui-composer) { width: var(--composer-width); }",
  ":root .nui-composer__field::placeholder { color: var(--muted-foreground); }",
  ":root .nui-composer:has(.nui-composer__field:focus-visible) { outline: var(--focus-ring-width) solid var(--ring); outline-offset: var(--focus-ring-gap); }",
  ":root .nui-composer__send { flex: none; width: var(--control-sm); height: var(--control-sm); border-radius: var(--radius-island-item); }",
  "@keyframes nui-composer-enter { from { opacity: 0; scale: var(--scale-menu-enter); } }",
  "@keyframes nui-composer-leave { to { opacity: 0; scale: var(--scale-menu-enter); } }",
  "@media (prefers-reduced-motion: no-preference) {",
  "  :root .nui-composer:not(.nui-comment-card-place > .nui-composer) { transform-origin: left top; animation: nui-composer-enter var(--duration-base) var(--ease-out-strong) both; }",
  "  :root .nui-composer[data-leaving] { animation: nui-composer-leave var(--duration-swap) var(--ease-exit) both; pointer-events: none; }",
  "}",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root .nui-composer:not(.nui-comment-card-place > .nui-composer) { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "}",
].join("\n");

/**
 * Dialogs and sheets enter and leave (design specification §4.9, #1713, parity/dialogs.md): a
 * dialog fades in from `scale-dialog` 0.8 over `duration-dialog` 250 on `ease-dialog` and leaves
 * the way it came; a sheet comes from its edge by its width over `duration-base` on
 * `ease-in-out-sharp` and goes back over `duration-swap` on `ease-exit`, mirrored right to left;
 * the scrim only fades, in and out over `duration-dialog`. The leaving overlay is a copy held for
 * the exit (`data-menu-closing`, dialogExit.ts); the overlay itself never takes the menus' exit,
 * and the scrim's enter never plays again as it leaves. Under reduced motion a dialog and a sheet
 * only fade, in and out over `duration-fast`: opacity stays, movement and scale go (4.9). The kit's
 * reduced form stopped every part's animation, so a recorded kit patch (tools/kitPatches.ts) and
 * `kitReducedMotion.ts` leave the dialog and the sheet out of it. The system's setting and the app's
 * mark both reach it.
 */
export const DIALOG_MOTION_CSS: string = [
  "@keyframes nui-dialog-scrim-in { from { opacity: 0; } }",
  "@keyframes nui-dialog-scrim-out { to { opacity: 0; } }",
  "@keyframes nui-dialog-in { from { opacity: 0; transform: scale(var(--scale-dialog)); } }",
  "@keyframes nui-dialog-out { to { opacity: 0; transform: scale(var(--scale-dialog)); } }",
  "@keyframes nui-sheet-in { from { transform: translateX(calc(100% + var(--space-2))); } }",
  "@keyframes nui-sheet-out { to { transform: translateX(calc(100% + var(--space-2))); } }",
  "@keyframes nui-sheet-in-rtl { from { transform: translateX(calc(-100% - var(--space-2))); } }",
  "@keyframes nui-sheet-out-rtl { to { transform: translateX(calc(-100% - var(--space-2))); } }",
  // The overlay that leaves is the scrim's host: it takes no press and no animation of its own.
  ":root .nui-overlay[data-menu-closing]:has(.nui-dialog, .nui-sheet) { pointer-events: none; animation: none; }",
  ":root .nui-overlay.nui-scrim:has(.nui-dialog, .nui-sheet)::before { animation: nui-dialog-scrim-in var(--duration-dialog) var(--ease-dialog) both; }",
  ":root .nui-overlay.nui-scrim[data-menu-closing]:has(.nui-dialog, .nui-sheet)::before { animation: nui-dialog-scrim-out var(--duration-dialog) var(--ease-dialog) both; }",
  ":root:not([data-reduced-motion]) .nui-overlay .nui-dialog { transform-origin: center; animation: nui-dialog-in var(--duration-dialog) var(--ease-dialog) both; }",
  ":root:not([data-reduced-motion]) .nui-overlay .nui-sheet { animation: nui-sheet-in var(--duration-base) var(--ease-in-out-sharp) both; }",
  ":root:not([data-reduced-motion]) .nui-overlay .nui-sheet:dir(rtl) { animation-name: nui-sheet-in-rtl; }",
  ":root:not([data-reduced-motion]) .nui-overlay[data-menu-closing] .nui-dialog { animation: nui-dialog-out var(--duration-dialog) var(--ease-dialog) both; }",
  ":root:not([data-reduced-motion]) .nui-overlay[data-menu-closing] .nui-sheet { animation: nui-sheet-out var(--duration-swap) var(--ease-exit) both; }",
  ":root:not([data-reduced-motion]) .nui-overlay[data-menu-closing] .nui-sheet:dir(rtl) { animation-name: nui-sheet-out-rtl; }",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root .nui-overlay :is(.nui-dialog, .nui-sheet) { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "  :root .nui-overlay[data-menu-closing] :is(.nui-dialog, .nui-sheet) { animation: nui-dialog-scrim-out var(--duration-fast) var(--ease-standard) both; }",
  "}",
  ":root[data-reduced-motion] .nui-overlay :is(.nui-dialog, .nui-sheet) { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  ":root[data-reduced-motion] .nui-overlay[data-menu-closing] :is(.nui-dialog, .nui-sheet) { animation: nui-dialog-scrim-out var(--duration-fast) var(--ease-standard) both; }",
].join("\n");

/**
 * The chrome under Windows high contrast (forced colors), where we must read better than Miro:
 * - The kit outlines the rail's, the zoom card's, the context toolbar's and the board actions'
 *   wrappers, which it once drew as the islands; the islands are now the toolbars inside them,
 *   which the floating material already outlines (`MATERIAL_CSS`), so the wrapper's square
 *   outline is a second, wrong one and goes. The minimap and a flyout are islands and keep theirs.
 * - A block header's icon and its action buttons are masked glyphs painted in
 *   `--nui-header-icon-ink` (`maskedInk` in the canvas): forced colors would repaint a mask's
 *   ground as `Canvas` and the glyph would vanish, so they keep their own colors and take
 *   `CanvasText`.
 */
export const FORCED_COLORS_CSS: string = [
  "@media (forced-colors: active) {",
  "  :root :is(.nui-tool-rail, .nui-zoom-control, .nui-context-toolbar, .nui-board-actions) { border: 0; }",
  "  :root :is([data-header-icon], [data-header-action]) { forced-color-adjust: none; --nui-header-icon-ink: CanvasText; }",
  "}",
].join("\n");

/**
 * A tool that is unavailable for now (the rail's Undo with nothing to undo, #1715): it takes the
 * one disabled treatment on its content (`DISABLED_CSS`), but unlike a disabled button it stays a
 * target for the pointer and takes the keyboard, so its tooltip can say why. It has no hover fill,
 * no pressed fill and no pressed scale, whether the press is the pointer's or a held Enter or Space
 * (`data-key-press`, keyPress.ts), and its focus ring is the kit's own.
 */
export const UNAVAILABLE_TOOL_CSS: string = [
  ':root :is(.nui-toolbar-button, .nui-button)[data-unavailable="true"] { cursor: default; }',
  // An icon button has no label to dim beside its fill: the whole control takes `opacity-disabled`, so
  // it reads as unavailable at once (a check that reads the control's own opacity sees it too, #3503).
  ':root .nui-button[data-unavailable="true"][data-size^="icon"] { opacity: var(--opacity-disabled); }',
  ':root .nui-button[data-unavailable="true"][data-size^="icon"] > * { opacity: 1; }',
  ':root .nui-button[data-unavailable="true"][aria-disabled="true"]:is(:hover, :active, [data-key-press="true"]) { scale: none; }',
  // An unavailable button takes no hover fill: it holds its resting fill, border and color (#3228).
  ':root .nui-button[data-variant="outline"][data-unavailable="true"][aria-disabled="true"]:is(:hover, :active, [data-key-press="true"]) { --nui-button-bg: var(--card); --nui-button-border: var(--input); --nui-button-fg: var(--foreground); }',
  ':root .nui-button[data-variant="ghost"][data-unavailable="true"][aria-disabled="true"]:is(:hover, :active, [data-key-press="true"]) { --nui-button-bg: transparent; --nui-button-fg: var(--foreground); background: transparent; }',
  ':root .nui-toolbar-button[data-unavailable="true"][aria-disabled="true"]:is(:hover, :active, [data-key-press="true"]) { background: transparent; scale: none; }',
  // A segmented item that cannot apply (#2962): focusable and dimmed by its content, so its tooltip is not dimmed.
  ':root .nui-segmented-control__item[data-unavailable="true"] { position: relative; cursor: default; }',
  ':root .nui-segmented-control__item[data-unavailable="true"] > :not(.nui-segmented-control__tip) { opacity: var(--opacity-disabled); }',
  ':root .nui-segmented-control__item[data-unavailable="true"]:hover { color: var(--muted-foreground); }',
  // Its reason is a tooltip under the item after the tooltip delay on hover, at once on keyboard focus, and Escape hides it, as a tab's does.
  ':root .nui-segmented-control:has(> .nui-segmented-control__item[data-unavailable="true"]:is(:hover, :focus-visible) > .nui-segmented-control__tip) { overflow: visible; }',
  ":root .nui-segmented-control__tip { position: absolute; top: calc(100% + var(--space-2)); left: 50%; z-index: var(--z-popover); display: none; transform: translateX(-50%); cursor: default; }",
  ':root .nui-segmented-control__tip::before { content: ""; position: absolute; inset-inline: 0; bottom: 100%; height: var(--space-2); }',
  ':root .nui-segmented-control__item[data-unavailable="true"]:hover > .nui-segmented-control__tip { display: flex; animation: nui-tabs-tip-in var(--duration-fast) var(--ease-standard) var(--duration-tooltip-delay) both; }',
  ':root .nui-segmented-control__item[data-unavailable="true"]:focus-visible > .nui-segmented-control__tip { display: flex; animation: none; }',
  ':root .nui-segmented-control__item[data-unavailable="true"][data-tip-hidden] > .nui-segmented-control__tip { display: none; }',
].join("\n");

/**
 * The segmented control's sliding thumb (#1711, design specification 4.7 and the motion table's
 * "Segmented thumb": slides over `duration-base` on `ease-standard`, jumps under reduced motion).
 * The kit patch draws one `__thumb` under the items at the active item's place and marks the
 * control `data-thumb`; the thumb takes the active chip's look (the pill's raised chip, the nav's
 * `sidebar-accent`), the active item drops its own fill, and its shadow unless it is focused, while the thumb
 * is there, so a chip never shows at the destination before the thumb arrives; its focus ring is the
 * kit's one ring (`FOCUS_CSS`, ADR-0410), left as it is. Under forced colors the thumb hides and the kit's own active treatment draws. The
 * control is the thumb's positioned parent from its first draw, not once `data-thumb` is set: the
 * thumb is measured before that mark, and a measure against the page's own parent put the thumb
 * off by that parent's place until the next change.
 */
export const SEGMENTED_THUMB_CSS: string = [
  ":root .nui-segmented-control { position: relative; isolation: isolate; }",
  ":root .nui-segmented-control__thumb { position: absolute; top: 0; left: 0; z-index: 0; border-radius: var(--radius-full); pointer-events: none; }",
  ':root .nui-segmented-control__thumb[data-variant="pill"] { background: light-dark(var(--card), var(--input)); box-shadow: var(--shadow-xs), inset 0 0 0 1px var(--glass-border); }',
  ':root .nui-segmented-control__thumb[data-variant="nav"] { background: var(--sidebar-accent); }',
  ":root .nui-segmented-control[data-thumb] > .nui-segmented-control__item { position: relative; z-index: 1; }",
  ":root:not([data-reduced-motion]) .nui-segmented-control__thumb { transition: transform var(--duration-base) var(--ease-standard), width var(--duration-base) var(--ease-standard), height var(--duration-base) var(--ease-standard); }",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root .nui-segmented-control__thumb { transition: none; }",
  "}",
  "@media (forced-colors: none) {",
  '  :root .nui-segmented-control[data-thumb] > .nui-segmented-control__item[data-state="active"] { background: transparent; }',
  '  :root .nui-segmented-control[data-thumb] > .nui-segmented-control__item[data-state="active"]:not(:focus-visible) { box-shadow: none; }',
  "}",
  "@media (forced-colors: active) {",
  "  :root .nui-segmented-control__thumb { display: none; }",
  "}",
].join("\n");

/**
 * A full width segmented control shares its width equally between its items (the kit's own note on
 * `fullWidth`), but the build caps each item at `tab-max-width` 200, so a wide control left a gap at its
 * end and its thumb stopped short of the track (the scroll wheel choice in Settings, ADR-0571). The cap
 * goes while the control is full width; an ordinary control keeps it.
 */
export const SEGMENTED_FULL_WIDTH_CSS: string =
  ":root .nui-segmented-control[data-full-width] > .nui-segmented-control__item[data-full-width] { max-width: none; }";

/**
 * The sidebar's one sliding ground (#1722, design specification 4.2.1 and 4.2.2, question 44): the
 * kit patch draws one `__thumb` under a group's rows at the current row's place and marks the
 * content `data-thumb`; the thumb takes the current row's `selection-soft` fill and slides to the
 * next current row over `duration-base` on `ease-standard`, and the current row drops its own fill
 * while the thumb is there, so a row never shows the fill at the destination before the thumb
 * arrives. Under reduced motion, the policy's mark on the root, it jumps. Under forced colors the
 * thumb hides and the kit's own current-row treatment draws.
 */
export const SIDEBAR_THUMB_CSS: string = [
  ":root .nui-sidebar-group__content { position: relative; isolation: isolate; }",
  ":root .nui-sidebar-group__thumb { position: absolute; top: 0; left: 0; z-index: 0; border-radius: var(--radius-lg); background: var(--selection-soft); pointer-events: none; }",
  ":root .nui-sidebar-group__content[data-thumb] .nui-sidebar-item { z-index: 1; }",
  ":root:not([data-reduced-motion]) .nui-sidebar-group__thumb { transition: transform var(--duration-base) var(--ease-standard), width var(--duration-base) var(--ease-standard), height var(--duration-base) var(--ease-standard); }",
  "@media (forced-colors: none) {",
  // A pressed current row keeps the pressed fill: the thumb's fill is for the row at rest.
  '  :root .nui-sidebar-group__content[data-thumb] .nui-sidebar-item[data-state="active"]:not(:active):not([data-key-press="true"]) { background: transparent; }',
  "}",
  "@media (forced-colors: active) {",
  "  :root .nui-sidebar-group__thumb { display: none; }",
  "}",
].join("\n");

/**
 * Settings' rows that a search found or jumped to (design 4.2.6, #1733): a row the Find a setting
 * field matches takes a `selection-soft` edge fill, and the row a jump lands on takes the same
 * fill whole for `duration-flash` (the page removes `data-flash`). The fill fades over
 * `duration-base`, and at once under reduced motion.
 */
export const SETTINGS_FIND_CSS: string = [
  ":root [data-setting] { border-radius: var(--radius-lg); transition: background-color var(--duration-base) var(--ease-standard); }",
  ":root [data-setting][data-found] { box-shadow: inset 0 0 0 var(--stroke-hairline) var(--selection); }",
  ":root [data-setting][data-flash] { background: var(--selection-soft); }",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root [data-setting] { transition: none; }",
  "}",
].join("\n");

/**
 * How many steps of the cascade a Home card takes at most: `duration-stagger` apart, so twelve
 * steps end the cascade by 600 ms (design 4.2.1).
 */
export const CASCADE_STEPS = 12;

/**
 * Home's board cards cascade in when a project opens (design 4.2.1, #1722): each rises from
 * `space-2` below and fades in over `duration-entrance` on `ease-out-strong`, one `duration-stagger`
 * after the one before (a card's wrapper's `data-cascade` is its step, capped at CASCADE_STEPS so the whole
 * cascade ends within 600 ms). The wrapper is not a kit part, so the kit's reduced forms (which
 * switch every kit part's animation off) leave its fade alone. The animation holds the card at its
 * start only until it begins, so the card's own hover and press states are never overridden. Under
 * reduced motion every card fades in together over `duration-fast`.
 */
export const HOME_CASCADE_CSS: string = [
  "@keyframes nui-card-cascade { from { opacity: 0; transform: translateY(var(--space-2)); } }",
  "@keyframes nui-card-cascade-fade { from { opacity: 0; } }",
  ":root:not([data-reduced-motion]) [data-cascade] { animation: nui-card-cascade var(--duration-entrance) var(--ease-out-strong) backwards; }",
  ...Array.from(
    { length: CASCADE_STEPS },
    (_, step) =>
      `:root:not([data-reduced-motion]) [data-cascade="${step + 1}"] { animation-delay: calc(${
        step + 1
      } * var(--duration-stagger)); }`,
  ),
  ":root[data-reduced-motion] [data-cascade] { animation: nui-card-cascade-fade var(--duration-fast) var(--ease-standard) backwards; }",
].join("\n");

/**
 * Settings' section column cross fades in when a section is switched to (design 4.2.2, #1722): over
 * `duration-swap` on `ease-standard` with `blur-swap`, as the docked panels swap. Under reduced
 * motion, the motion policy's mark on the root (ADR-0412), the column is a plain swap.
 */
export const SETTINGS_SWAP_CSS: string = [
  "@keyframes nui-settings-swap { from { opacity: 0; filter: blur(var(--blur-swap)); } }",
  ":root:not([data-reduced-motion]) [data-settings-content][data-swap] { animation: nui-settings-swap var(--duration-swap) var(--ease-standard) backwards; }",
].join("\n");

/**
 * Every amendment, for the page's style after the kit's own sheet: the breath, the islands'
 * geometry, the floating radius, the flyout, the swatch hover, the floating material, the pressed
 * state, the one disabled treatment, the one focus ring, and presses only on visible islands,
 * then the menus' geometry over the material, so a menu keeps its own radius, then one tooltip
 * bubble, the rail's flyouts' motion, the board full bleed, the sticky's paper (ADR-0442), the
 * empty state's cascade, the media panel, the chat stream's parts, the menus' scroll, the note
 * prose's face (#2885), the chrome under forced colors, the segmented control's sliding thumb, the
 * unavailable tools and last the settings that raise contrast.
 */
export const KIT_AMENDMENTS_CSS: string = [
  BREATH_CSS,
  ISLAND_CSS,
  FLOATING_RADIUS_CSS,
  FLYOUT_CSS,
  STICKY_SWATCH_EDGE_CSS,
  SWATCH_HOVER_CSS,
  ISLAND_PRESS_CSS,
  MATERIAL_CSS,
  TITLE_BAR_SIZE_CSS,
  TITLE_BAR_STATES_CSS,
  TITLE_BAR_INACTIVE_CSS,
  PRESSED_CSS,
  DISABLED_CSS,
  FOCUS_CSS,
  MENU_GEOMETRY_CSS,
  MENU_MOTION_CSS,
  TOOLTIP_CSS,
  FLYOUT_MOTION_CSS,
  REDUCED_MOTION_CSS,
  ARMED_INDICATOR_CSS,
  MINIMAP_MOTION_CSS,
  SETTINGS_FIND_CSS,
  SIDEBAR_THUMB_CSS,
  HOME_CASCADE_CSS,
  HOME_MOTION_CSS,
  HOME_CARD_PRESS_CSS,
  HOME_CHIPS_CSS,
  HOME_START_CSS,
  HOME_CARDS_CSS,
  SETTINGS_SWAP_CSS,
  FIND_MOTION_CSS,
  VISUAL_PASS_CSS,
  CHROME_TYPE_CSS,
  ISLAND_DETAILS_CSS,
  TOOLS_PANEL_CSS,
  TOOLS_ORDER_CSS,
  BOARD_TITLE_CSS,
  DOCKED_PANEL_CSS,
  SHORTCUTS_SHEET_CSS,
  COMMENT_PIN_CSS,
  COMPOSER_CSS,
  TOAST_AND_BANNER_CSS,
  OVERLAY_CSS,
  TITLE_STRIP_CSS,
  NAVIGATION_PANEL_CSS,
  SETTINGS_SIDEBAR_CSS,
  RADIO_TARGET_CSS,
  CHECKBOX_TARGET_CSS,
  PANEL_DRAG_CSS,
  DIALOG_CSS,
  DIALOG_MOTION_CSS,
  STICKY_PAPER_CSS,
  EMPTY_STATE_CSS,
  MEDIA_PANEL_CSS,
  MOTION_DEMO_CSS,
  SWAP_STACK_CSS,
  CHAT_STREAM_CSS,
  MENU_SCROLL_CSS,
  NOTE_FACE_CSS,
  ROW_DRAG_CSS,
  FORCED_COLORS_CSS,
  TITLE_BAR_FORCED_COLORS_CSS,
  SEGMENTED_THUMB_CSS,
  SEGMENTED_FULL_WIDTH_CSS,
  UNAVAILABLE_TOOL_CSS,
  MORE_CONTRAST_CSS,
].join("\n");
