/**
 * @module
 * The kit amendments for the settings sidebar, the radio target and the navigation panel with its dock
 * (ADR-0462, ADR-0574, #3311, #3312, #3314), kept apart from `kitAmendments.ts` so that file stays under
 * the size a file may hold. The sheet in `kitAmendments.ts` lists each of these.
 */

/**
 * Settings' sections take the navigation panel's place (ADR-0574): the sidebar's rows sit where the
 * panel's do, `chrome-inset` in and `navigation-panel-width` wide, and the page's card starts at the
 * same edge as the board's, so nothing moves between the two. The workspace's own 8 px gutter and
 * gap are taken back from the sidebar's box, only where the sidebar is in the dock's screen (the
 * dock is where the page's edge is the window's); outside it, in a story or a sheet, nothing moves.
 * Its first row, Back at `control-lg`, starts `space-2` from the top like the panel's vault row, so the
 * two share one baseline (#3312).
 * Below `bp-narrow` the sidebar is the kit's drawer, opened from the page's menu button (#3310), and
 * keeps the kit's own box; from there to `bp-sidebar-full` it stays the full sidebar, not the rail.
 */
export const SETTINGS_SIDEBAR_CSS: string = [
  // Below bp-narrow the sidebar is the kit's drawer over the page, which keeps its own box.
  "@media (width >= 47.5rem) /* bp-narrow, 760 px */ {",
  "  :root .nui-dock__content > .nui-workspace > #settings-sidebar { margin-inline: calc(-1 * var(--space-2)); padding-block-start: var(--space-2); }",
  "  :root .nui-dock__content > .nui-workspace > #settings-sidebar .nui-sidebar__header .nui-button { --nui-button-h: var(--control-lg); }",
  "}",
  // From bp-narrow to bp-sidebar-full the kit draws the 56 px rail, which cannot hold the find
  // field (6 px wide); Settings keeps its full sidebar there, as wide as the panel it replaces.
  "@media (47.5rem <= width < 64rem) /* bp-narrow to bp-sidebar-full, 760 to 1,024 px */ {",
  '  :root #settings-sidebar[data-collapsed="auto"] { width: var(--sidebar-width); }',
  '  :root #settings-sidebar[data-collapsed="auto"] > .nui-sidebar__full { display: flex; }',
  '  :root #settings-sidebar[data-collapsed="auto"] > .nui-sidebar__rail { display: none; }',
  "}",
].join("\n");

/**
 * A radio is drawn `icon-md` 18, under the 24 px target (`hit-target-min`, WCAG 2.5.8): like the
 * unlabeled checkbox and the small switch it extends its box to the target with a centered
 * `::before`, which takes the radio's own presses (#3311). Choices stand `space-4` apart, so the
 * extension, 3 px each way, never meets the next choice's.
 */
export const RADIO_TARGET_CSS: string = [
  ":root .nui-radio-group__radio { position: relative; }",
  ':root .nui-radio-group__radio::before { content: ""; position: absolute; inset: min(0px, calc((100% - var(--hit-target-min)) / 2)); }',
].join("\n");

/**
 * The navigation panel and its dock (ADR-0462): the panel is `navigation-panel-width` 264 on the
 * ground, `chrome-inset` from the window's start edge, in the flow beside the board once it has
 * slid in, so the board's card starts `space-2` after it; over the board (`position: absolute`)
 * while it slides and in a window narrower than `dock-min-window`, where it is lifted with
 * `shadow-overlay`. It slides in by transform alone over `duration-base` on `ease-out-expo` and
 * out over `duration-swap` on `ease-exit`, mirrored right to left; nothing moves under reduced
 * motion. An overlay has a scrim behind it, `scrim` over the whole dock below the title bar, which fades with the
 * slide and closes the panel on a press (#3314). Rows are the kit's sidebar items, `control-lg` 40, placed by the scroll window; the
 * headings are group labels; the foot is ruled off.
 *
 * The list scrolls, so it would cut the ring of a focused row on every side (#3263). It takes a
 * padding of the ring's reach (the gap and the width of the one ring) and the same margin the other
 * way, so the rows, their offsets and the list's place on the screen are what they were and the
 * whole ring shows.
 */
export const NAVIGATION_PANEL_CSS: string = [
  ":root .nui-dock { position: relative; display: flex; flex: 1 1 auto; min-height: 0; min-width: 0; }",
  ":root .nui-dock__end { flex: none; box-sizing: border-box; }",
  ":root .nui-dock__content { display: flex; flex-direction: column; flex: 1 1 0; min-width: 0; min-height: 0; }",
  ":root .nui-dock__slot { position: absolute; inset-block: 0; inset-inline-start: 0; z-index: var(--z-panel); box-sizing: border-box; width: calc(var(--navigation-panel-width) + var(--chrome-inset)); padding-block: 0 var(--space-2); padding-inline: var(--chrome-inset) 0; background: var(--background); }",
  ':root .nui-dock__slot[data-flow="true"] { position: relative; z-index: auto; flex: none; }',
  ':root .nui-dock[data-mode="overlay"] .nui-dock__slot { z-index: var(--z-popover); box-shadow: var(--shadow-overlay); }',
  ":root .nui-dock__scrim { position: absolute; inset: 0; z-index: var(--z-popover); background: var(--scrim); }",
  ':root .nui-dock[data-phase="closing"] .nui-dock__scrim { pointer-events: none; }',
  "@keyframes nui-scrim-in { from { opacity: 0; } }",
  "@keyframes nui-scrim-out { to { opacity: 0; } }",
  "@keyframes nui-nav-in { from { transform: translateX(-100%); } }",
  "@keyframes nui-nav-out { to { transform: translateX(-100%); } }",
  "@keyframes nui-nav-in-rtl { from { transform: translateX(100%); } }",
  "@keyframes nui-nav-out-rtl { to { transform: translateX(100%); } }",
  "@media (prefers-reduced-motion: no-preference) {",
  '  :root .nui-dock[data-phase="opening"] .nui-dock__slot { animation: nui-nav-in var(--duration-base) var(--ease-out-expo) both; }',
  '  :root .nui-dock[data-phase="opening"] .nui-dock__scrim { animation: nui-scrim-in var(--duration-base) var(--ease-standard) both; }',
  '  :root .nui-dock[data-phase="closing"] .nui-dock__scrim { animation: nui-scrim-out var(--duration-swap) var(--ease-exit) both; }',
  '  :root .nui-dock[data-phase="closing"] .nui-dock__slot { animation: nui-nav-out var(--duration-swap) var(--ease-exit) both; }',
  '  :root .nui-dock[data-phase="opening"] .nui-dock__slot:dir(rtl) { animation-name: nui-nav-in-rtl; }',
  '  :root .nui-dock[data-phase="closing"] .nui-dock__slot:dir(rtl) { animation-name: nui-nav-out-rtl; }',
  "}",
  ':root .nui-sidebar-item[data-menu="true"] > .nui-sidebar-item__trailing[data-text="true"] { margin-inline-end: calc(var(--control-sm) + var(--space-1) * 2 - var(--row-padding-x)); }',
  ':root .nui-sidebar-item[data-menu="true"][data-reveal="hover"]:is(:hover, :focus-within, [data-active="true"], :has(> .nui-sidebar-item__menu[aria-expanded="true"])) > .nui-sidebar-item__trailing[data-text="true"] { opacity: 1; }',
  // A row with a menu keeps its label button the height of the row (#3600): the kit's stretched
  // press area already covers the row, but the button's own box was 20 px, under the 24 px target
  // the checks read. The line height is the row's, so the text stays where it was.
  ':root .nui-sidebar-item[data-split="true"] > .nui-sidebar-item__main.nui-sidebar-item__label { align-self: stretch; line-height: var(--control-lg); }',
  ":root .nui-nav-panel { display: flex; flex-direction: column; box-sizing: border-box; width: 100%; height: 100%; min-height: 0; }",
  // The overlay takes the keyboard on itself when it opens (#3924) and Tab then goes to its first
  // control, which draws the ring; the panel's own box is the whole strip, so it draws none.
  ":root .nui-nav-panel:focus { outline: none; }",
  ":root .nui-nav-panel__head { flex: none; padding-block: var(--space-2); }",
  ":root .nui-nav-panel__search { flex: none; padding-block: 0 var(--space-2); }",
  ":root .nui-nav-panel__list { flex: 1 1 0; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; margin: calc(-1 * (var(--focus-ring-gap) + var(--focus-ring-width))); padding: calc(var(--focus-ring-gap) + var(--focus-ring-width)); }",
  ":root .nui-nav-panel__row { position: absolute; inset-inline: 0; height: var(--control-lg); }",
  ":root .nui-nav-panel__heading { display: flex; align-items: flex-end; box-sizing: border-box; height: var(--control-lg); padding: 0 var(--row-padding-x) var(--space-1); color: var(--muted-foreground); font-family: var(--font-sans); font-size: var(--text-group-label-size); line-height: var(--text-group-label-line); font-weight: 500; }",
  // A note in the panel's search: its words over its board's name, two lines that fill the row, the
  // words cut with an ellipsis like every name. The fill under a waiting note is a tint of
  // the muted text color, because the skeleton fill is one step under the card ground and does not
  // show on the sidebar's ground.
  ":root .nui-nav-panel__note { display: flex; flex-direction: column; min-width: 0; text-align: start; }",
  ":root .nui-nav-panel__note > .nui-nav-panel__name { line-height: var(--text-small-line); }",
  ":root .nui-nav-panel__note-board { color: var(--muted-foreground); font-size: var(--text-caption-size); line-height: var(--text-caption-line); }",
  ":root .nui-nav-panel__wait { display: flex; flex-direction: column; justify-content: center; gap: var(--space-1); box-sizing: border-box; height: var(--control-lg); padding-inline: var(--row-padding-x); }",
  ":root .nui-nav-panel__bar { height: var(--skeleton-bar); width: 85%; border-radius: var(--radius-xs); background: color-mix(in srgb, var(--muted-foreground) 18%, transparent); }",
  ':root .nui-nav-panel__bar[data-short="true"] { width: 50%; }',
  ":root .nui-nav-panel__name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
  ":root .nui-nav-panel__empty { margin: 0; padding: var(--space-2) var(--row-padding-x); color: var(--muted-foreground); font-family: var(--font-sans); font-size: var(--text-small-size); line-height: var(--text-small-line); }",
  // A row's count keeps its own room beside its More button (#3504): the button is revealed over the
  // row's end, so the count stands clear of it by the room it takes, as a trailing control does, and
  // stays drawn when the button shows. The kit faded the count under the button, which left the
  // count under the button's hit area at rest.
  ':root .nui-sidebar-item[data-menu="true"][data-reveal="hover"] > .nui-sidebar-item__count { margin-inline-end: calc(var(--control-sm) + var(--space-1) * 2 - var(--row-padding-x)); }',
  ':root .nui-sidebar-item[data-menu="true"][data-reveal="hover"]:is(:hover, :focus-within, [data-active="true"], :has(> .nui-sidebar-item__menu[aria-expanded="true"])) > .nui-sidebar-item__count { opacity: 1; }',
  ":root .nui-nav-panel__foot { flex: none; display: flex; flex-direction: column; gap: var(--space-0-5); padding-block: var(--space-2) 0; border-top: 1px solid var(--border); }",
].join("\n");
