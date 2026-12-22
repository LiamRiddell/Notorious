/**
 * @module
 * A pointed table's view as its window request asks for it (#1668, ADR-0477): the board keeps the
 * view's sort and filters by column id, and the dataset's actor does the sorting and filtering, so
 * the stored view is drawn. A part that cannot be a request (a column that is a name and no id, a
 * filter past the cap) is left out, and a sort or filter on a column the dataset no longer has is
 * refused by the dataset and the rows are loaded without them (`windowedRows.ts`).
 *
 * The table's tests are named as the window query names them (`is` is `equals`, `above` is
 * `greater`). A value that reads as a number is sent as one, since a number column holds numbers
 * and the query compares like with like.
 */
import { CONTENT_WINDOW_CAPS, type ContentWindowRequest } from "@notorious/plugins";
import type { TableView } from "@notorious/protocol";

/**
 * What the view adds to a window request.
 */
export type ViewRequest = Pick<ContentWindowRequest, "sort" | "filter">;

/**
 * The form of a field's id in a request.
 */
const FIELD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * The window query's operator for each test of a table's filter.
 */
const OPERATORS = {
  contains: "contains",
  is: "equals",
  isNot: "notEquals",
  empty: "empty",
  notEmpty: "notEmpty",
  above: "greater",
  below: "less",
} as const;

/**
 * Whether `column` can be named in a request.
 */
function isField(column: string): boolean {
  return column.length <= CONTENT_WINDOW_CAPS.field && FIELD_ID.test(column);
}

/**
 * `text` as the value a filter compares: a number when it reads as exactly one, else the text.
 */
function valueOf(text: string): string | number {
  const number = Number(text);
  return text.trim() !== "" && Number.isFinite(number) && String(number) === text.trim()
    ? number
    : text;
}

/**
 * The sort and filters of `view` as a window request names them; none for a view with neither.
 */
export function viewRequestOf(view: TableView | undefined): ViewRequest {
  if (view === undefined) return {};
  const sort = view.sort !== undefined && isField(view.sort.column)
    ? [{ field: view.sort.column, descending: view.sort.direction === "descending" }]
    : [];
  const filter = (view.filters ?? [])
    .filter((each) => isField(each.column))
    .slice(0, CONTENT_WINDOW_CAPS.filter)
    .map((each) => ({
      field: each.column,
      operator: OPERATORS[each.test],
      ...(each.value === undefined || each.test === "empty" || each.test === "notEmpty"
        ? {}
        : { value: valueOf(each.value) }),
    }));
  return {
    ...(sort.length === 0 ? {} : { sort }),
    ...(filter.length === 0 ? {} : { filter }),
  };
}
