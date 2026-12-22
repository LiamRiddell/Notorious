/**
 * @module
 * A table's filters as its Filter popover sets them (#1410, ADR-0331): the tests each column type
 * offers, a filter's value read as its column reads it, and the one `board.table.filter` change
 * each edit of the list runs. A filter naming a column the table no longer has passes every row
 * (tableValues.ts), so the popover shows only the filters whose column is there, and its next
 * change leaves the others out. Every value is checked before it is sent: a number or a date that
 * does not read as one, or a choice the column does not offer, is refused naming the column, never
 * sent to hide every row.
 *
 * ```mermaid
 * flowchart LR
 *   TABLE["The table: columns, view"] --> LIVE["liveFilters"]
 *   LIVE --> PANEL["Filter popover"]
 *   PANEL -->|"column, test or value changed"| READ["filterValue: the value as its column reads it"]
 *   READ -->|"reads"| RUN["board.table.filter: the whole list, one change"]
 *   READ -->|"does not"| SAY["Said under the field, nothing sent"]
 * ```
 */
import {
  cellText,
  columnName,
  MAX_CELL_TEXT,
  MAX_TABLE_FILTERS,
  type TableColumn,
  type TableColumnType,
  type TableData,
  type TableFilter,
  type TableFilterTest,
  typedCell,
} from "@notorious/model/blocks";
import { type ActionTarget } from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import { columnTakes } from "./cellWords.ts";
import { call } from "./tableMenus.ts";

/**
 * The tests a text, person or link column offers.
 */
const TEXT_TESTS: readonly TableFilterTest[] = Object.freeze([
  "contains",
  "is",
  "isNot",
  "empty",
  "notEmpty",
]);

/**
 * The tests a number or a date column offers: above and below compare as the column sorts.
 */
const ORDERED_TESTS: readonly TableFilterTest[] = Object.freeze([
  "is",
  "isNot",
  "above",
  "below",
  "empty",
  "notEmpty",
]);

/**
 * The tests a choice column offers.
 */
const CHOICE_TESTS: readonly TableFilterTest[] = Object.freeze([
  "is",
  "isNot",
  "empty",
  "notEmpty",
]);

/**
 * The tests a column of `type` offers, in the popover's order.
 */
export function testsFor(type: TableColumnType): readonly TableFilterTest[] {
  if (type === "number" || type === "date") return ORDERED_TESTS;
  return type === "choice" ? CHOICE_TESTS : TEXT_TESTS;
}

/**
 * Whether a test compares the cell with a value; empty and not empty take none.
 */
export function takesValue(test: TableFilterTest): boolean {
  return test !== "empty" && test !== "notEmpty";
}

/**
 * The filters of the table's view whose column the table has, in order.
 */
export function liveFilters(table: TableData): readonly TableFilter[] {
  const columns = new Set(table.columns.map((column) => column.id));
  return (table.view?.filters ?? []).filter((filter) => columns.has(filter.column));
}

/**
 * A value as a filter of `column` keeps it, or why it cannot be one: for a number or a date, text
 * that reads as one (`1,200` as 1200); for a choice, one of its choices, kept by its name, which
 * is what the filter compares; any other text up to a cell's length. Empty text is no value yet.
 */
export function filterValue(
  column: TableColumn,
  at: number,
  test: TableFilterTest,
  typed: string,
): { readonly value: string } | { readonly problem: string } {
  if (!takesValue(test) || typed.trim() === "") return { value: "" };
  if (typed.length > MAX_CELL_TEXT || !typed.isWellFormed()) {
    return { problem: translate("table.filterTooLong", { max: MAX_CELL_TEXT }) };
  }
  const typesOwn = column.type === "number" || column.type === "date" || column.type === "choice";
  if (!typesOwn) return { value: typed };
  const read = typedCell(column, typed);
  if (read === undefined || read === "") {
    return { problem: columnTakes(column, columnName(column, at)) };
  }
  return { value: column.type === "choice" ? cellText(column, read) : read };
}

/**
 * The filter `filter` set to `column`: its test kept when the column offers it, else the
 * column's first, and its value kept when it still reads as the column's.
 */
export function onColumn(filter: TableFilter, column: TableColumn, at: number): TableFilter {
  const tests = testsFor(column.type);
  const test = tests.includes(filter.test) ? filter.test : tests[0] ?? "contains";
  const kept = filterValue(column, at, test, filter.value ?? "");
  const value = "value" in kept ? kept.value : "";
  return { column: column.id, test, ...(value === "" ? {} : { value }) };
}

/**
 * A new filter on the table's first column, with its first test and no value; null for a table
 * with no columns.
 */
export function newFilter(table: Pick<TableData, "columns">): TableFilter | null {
  const column = table.columns[0];
  return column === undefined ? null : onColumn({ column: column.id, test: "contains" }, column, 0);
}

/**
 * Whether one more filter may be added: at most MAX_TABLE_FILTERS.
 */
export function roomForFilter(filters: readonly TableFilter[]): boolean {
  return filters.length < MAX_TABLE_FILTERS;
}

/**
 * The one change that sets table `id`'s filters to `filters`, each sent with a value only when it
 * has one.
 */
export function filtersCall(id: string, filters: readonly TableFilter[]): ActionTarget {
  return call("board.table.filter", {
    id,
    filters: filters.slice(0, MAX_TABLE_FILTERS).map((filter) => ({
      column: filter.column,
      test: filter.test,
      ...(filter.value === undefined || filter.value === "" ? {} : { value: filter.value }),
    })),
  });
}

/**
 * `filters` with the filter at `index` made `next`, or taken away with null; an index past the
 * list changes nothing.
 */
export function withFilter(
  filters: readonly TableFilter[],
  index: number,
  next: TableFilter | null,
): readonly TableFilter[] {
  if (!Number.isInteger(index) || index < 0 || index >= filters.length) return filters;
  return next === null
    ? filters.filter((_, at) => at !== index)
    : filters.map((filter, at) => at === index ? next : filter);
}

/**
 * How the Filter cell names what is set: "2 filters", or undefined for none.
 */
export function filtersSaid(filters: readonly TableFilter[]): string | undefined {
  return filters.length === 0
    ? undefined
    : translate("table.filterCount", { count: filters.length });
}
