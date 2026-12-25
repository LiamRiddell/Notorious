/**
 * @module
 * The style of the writer line part (`writerLine.tsx`), every value a kit token, in the kit
 * amendments sheet (ADR-0410, ADR-0686). The line itself is the kit's `ListRow`.
 */

/**
 * The line (#4328): the writer's name on two lines at most and then cut with an ellipsis, and a
 * count whose digits keep their width as it falls. Why Undo all cannot be used is said whole, on
 * as many lines as it takes.
 */
export const WRITER_LINE_CSS = [
  ":root .nui-writer-line { min-width: 0; font-variant-numeric: tabular-nums; }",
  ":root .nui-writer-line__name { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; min-width: 0; max-width: 100%; overflow: hidden; overflow-wrap: anywhere; white-space: normal; }",
  ":root .nui-writer-line .nui-list-row__status-text { display: block; }",
].join("\n");
