/**
 * @module
 * The style of the change row part (`changeRow.tsx`), every value a kit token, in the kit
 * amendments sheet (ADR-0410, ADR-0686). The row itself is the kit's `ListRow`.
 */

/**
 * The lines inside the row's button (#4328): the name in the row's title type, on three lines at
 * most and then cut with an ellipsis, so most of a long sentence reads in the narrowest panel;
 * under it who, what and when in `muted-foreground`; and the words for a change that was put back,
 * after their icon. Why an Undo cannot be used is said whole, on as many lines as it takes, where
 * the kit's row stops at two.
 *
 * Undo stands beside the name alone, and every line under the name has the row's full width, so
 * who, what and when stay on one line (#4415): the writer's name is cut first, what they did only
 * past half the line, and when never. The kit's row gives its actions a column as tall as the row,
 * so here its three columns (avatar, name, Undo) are handed down as subgrids to the lines inside
 * the button, whose markup and reading order stay as they are. Undo is taller than the name's line,
 * so it is centered on that line and gives back what it stands out by. In a web view with no
 * subgrid the row is the kit's, and when goes on to a second line in place of being cut.
 */
export const CHANGE_ROW_CSS = [
  ":root .nui-change-row { min-width: 0; }",
  ":root .nui-change-row__avatar { display: flex; }",
  ":root .nui-change-row__name { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; min-width: 0; max-width: 100%; overflow: hidden; overflow-wrap: anywhere; white-space: normal; }",
  ":root :is(.nui-change-row__writer, .nui-change-row__did) { display: block; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
  ":root :is(.nui-change-row__facts, .nui-change-row__back) { display: flex; min-width: 0; align-items: center; color: var(--muted-foreground); }",
  ":root .nui-change-row__facts { flex-wrap: wrap; column-gap: var(--space-2); }",
  ":root .nui-change-row__back { gap: var(--space-1-5); margin-top: var(--space-1); }",
  ":root .nui-change-row .nui-list-row__status-text { display: block; }",
  ":root .nui-change-row__time { flex: none; font-variant-numeric: tabular-nums; }",
  "@supports (grid-template-columns: subgrid) {",
  ":root .nui-change-row .nui-list-row { grid-template-columns: auto minmax(40%, 1fr) minmax(0, auto); column-gap: 0; align-items: start; }",
  ":root .nui-change-row .nui-list-row__main { grid-column: 1 / -1; grid-row: 1; display: grid; grid-template-columns: subgrid; column-gap: 0; }",
  ":root .nui-change-row .nui-list-row__lead { margin-inline-end: var(--leading-gap); }",
  ":root .nui-change-row .nui-list-row__text { grid-column: 2 / -1; display: grid; grid-template-columns: subgrid; }",
  ":root .nui-change-row :is(.nui-list-row__title, .nui-list-row__hit) { display: grid; grid-template-columns: subgrid; }",
  ":root .nui-change-row :is(.nui-list-row__title, .nui-list-row__hit, .nui-list-row__status, .nui-change-row__facts, .nui-change-row__back) { grid-column: 1 / -1; }",
  ":root .nui-change-row .nui-change-row__name { grid-column: 1; }",
  ":root .nui-change-row .nui-list-row__end { grid-column: 3; grid-row: 1; margin-inline-start: var(--space-4); margin-block: calc((var(--text-body-medium-line) - var(--control-sm)) / 2); }",
  ":root .nui-change-row .nui-change-row__facts { flex-wrap: nowrap; column-gap: var(--space-1-5); margin-top: var(--space-1-5); }",
  ":root .nui-change-row .nui-change-row__back { margin-top: var(--space-1-5); }",
  ":root .nui-change-row .nui-change-row__did { flex: none; max-width: 50%; }",
  "}",
].join("\n");
