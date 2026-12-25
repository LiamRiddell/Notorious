/**
 * @module
 * The style of the mark beside a list row's reason, every value a kit token, in the kit amendments
 * sheet (ADR-0410). It stands in a file of its own because `kitAmendments.ts` is at the size a file
 * may have.
 */

/**
 * The mark beside a row's reason stands on the reason's first line, in the middle of it, as the
 * mark of a form field's error does (#4415). The kit's build puts it in the middle of all the
 * reason's lines, where it floats beside a reason of two or three. Every `ListRow` with a status
 * takes it, and a reason of one line looks as it did.
 */
export const ROW_STATUS_CSS: string = [
  ":root .nui-list-row__status { align-items: flex-start; }",
  ":root .nui-list-row__status-icon { margin-block-start: calc((var(--text-small-line) - var(--icon-xs)) / 2); }",
].join("\n");
