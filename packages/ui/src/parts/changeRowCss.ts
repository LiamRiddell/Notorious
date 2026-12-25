/**
 * @module
 * The style of the change row part (`changeRow.tsx`), every value a kit token, in the kit
 * amendments sheet (ADR-0410, ADR-0686). The row itself is the kit's `ListRow`.
 */

/**
 * The lines inside the row's button (#4328): the name in the row's title type, on three lines at
 * most and then cut with an ellipsis, so most of a long sentence reads in the narrowest panel;
 * under it who, what and when in `muted-foreground`, which go on to a second line in a narrow
 * panel, so one is cut only when it is wider than the row; and the words for a change that was put
 * back, after their icon. Why an Undo cannot be used is said whole, on as many lines as it takes,
 * where the kit's row stops at two.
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
].join("\n");
