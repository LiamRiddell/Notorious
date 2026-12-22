/**
 * @module
 * The kit amendments for a row dragged between rows (design specification 4.22, #3436): the
 * row held shows the pressed fill, and the insertion line the kit draws between rows (a
 * `stroke-emphasis` line in `selection`) gets its `handle-size` dot at its start and fades in over
 * `duration-fast`, so it does not pop. Reduced motion drops the fade. A project row a board dragged
 * from Home can go to lights with `selection-soft` and a `stroke-hairline` `selection` edge (#3441). Kept apart from
 * `kitAmendments.ts`, which sits at the size a file may hold.
 */

/**
 * A row held for a drag takes `accent-pressed` under its 40% opacity; the line's dot is a
 * `handle-size` circle in `selection` centered on the line at the row's padded start edge.
 */
export const ROW_DRAG_CSS: string = [
  ':root .nui-sidebar-item[data-dragging="true"] { background: var(--accent-pressed); }',
  ':root .nui-sidebar-item__drop::before { content: ""; position: absolute; inset-inline-start: 0; top: 50%; width: var(--handle-size); height: var(--handle-size); border-radius: var(--radius-full); background: var(--selection); translate: 0 -50%; }',
  // A project row a board dragged from Home can go to: the selection's soft ground and its hairline edge (#3441).
  ':root .nui-sidebar-item[data-drop-over="true"] { background: var(--selection-soft); box-shadow: inset 0 0 0 var(--stroke-hairline) var(--selection); }',
  "@keyframes nui-drop-line-in { from { opacity: 0; } }",
  "@media (prefers-reduced-motion: no-preference) {",
  "  :root .nui-sidebar-item__drop { animation: nui-drop-line-in var(--duration-fast) var(--ease-out-soft) both; }",
  "}",
  "@media (forced-colors: active) {",
  "  :root .nui-sidebar-item__drop::before { forced-color-adjust: none; background: Highlight; }",
  '  :root .nui-sidebar-item[data-drop-over="true"] { forced-color-adjust: none; background: Canvas; box-shadow: inset 0 0 0 var(--stroke-hairline) Highlight; }',
  "}",
].join("\n");
