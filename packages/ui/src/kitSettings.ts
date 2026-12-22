/**
 * @module
 * The Settings screen's amendments to the kit's build: the row a search finds or jumps to, and the
 * section column as a section is switched to.
 */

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
 * Settings' section column cross fades in when a section is switched to (design 4.2.2, #1722): over
 * `duration-swap` on `ease-standard` with `blur-swap`, as the docked panels swap. Under reduced
 * motion, the motion policy's mark on the root (ADR-0412), the column is a plain swap.
 */
export const SETTINGS_SWAP_CSS: string = [
  "@keyframes nui-settings-swap { from { opacity: 0; filter: blur(var(--blur-swap)); } }",
  ":root:not([data-reduced-motion]) [data-settings-content][data-swap] { animation: nui-settings-swap var(--duration-swap) var(--ease-standard) backwards; }",
].join("\n");
