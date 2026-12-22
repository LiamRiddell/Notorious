/**
 * @module
 * The words of a table's toolbar that name one of a set (#1410): each column type, each filter
 * test, each way a sort goes and each layout, as the message that says it. Kept as one message
 * each, so every one is said and translated whole.
 */
import type {
  TableColumnType,
  TableFilterTest,
  TableLayout,
  TableSortDirection,
} from "@notorious/model/blocks";
import type { TablesWordId } from "./tablesWords.ts";

/**
 * Each column type's name.
 */
export const TYPE_WORDS: Readonly<Record<TableColumnType, TablesWordId>> = Object.freeze({
  text: "table.typeText",
  number: "table.typeNumber",
  date: "table.typeDate",
  choice: "table.typeChoice",
  person: "table.typePerson",
  link: "table.typeLink",
});

/**
 * Each filter test, as it reads after a column's name ("is above").
 */
export const TEST_WORDS: Readonly<Record<TableFilterTest, TablesWordId>> = Object.freeze({
  contains: "table.testContains",
  is: "table.testIs",
  isNot: "table.testIsNot",
  empty: "table.testEmpty",
  notEmpty: "table.testNotEmpty",
  above: "table.testAbove",
  below: "table.testBelow",
});

/**
 * Each way a sort goes, as Sort's menu names it.
 */
export const DIRECTION_WORDS: Readonly<Record<TableSortDirection, TablesWordId>> = Object.freeze({
  ascending: "table.ascending",
  descending: "table.descending",
});

/**
 * Sorting by a column each way, as its column's menu names it.
 */
export const SORT_WORDS: Readonly<Record<TableSortDirection, TablesWordId>> = Object.freeze({
  ascending: "table.sortAscending",
  descending: "table.sortDescending",
});

/**
 * A sort as Sort's cell says it, after the column's name ("Weight, ascending").
 */
export const SORTED_WORDS: Readonly<Record<TableSortDirection, TablesWordId>> = Object.freeze({
  ascending: "table.sortedAscending",
  descending: "table.sortedDescending",
});

/**
 * Each layout's name.
 */
export const LAYOUT_WORDS: Readonly<Record<TableLayout, TablesWordId>> = Object.freeze({
  grid: "table.layoutGrid",
  cards: "table.layoutCards",
});
