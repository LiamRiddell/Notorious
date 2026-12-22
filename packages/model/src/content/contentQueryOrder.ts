/**
 * @module
 * How the content window query compares, filters and orders rows (ADR-0437, #1754). Pure
 * functions over the values a field index holds, with no CRDT code.
 *
 * - A value is read as plain and comparable (`ContentQueryValue`); anything else is empty.
 * - Text compares without case, by code unit, so a sort of 50,000 rows needs no collator.
 * - Empty values (`null`, `""`) sort last whichever way a sort runs, as a table shows them.
 * - Ties fall back to the next sort, then to the row's place in the unsorted order, so every
 *   replica and every answer orders rows the same.
 */
import type {
  ContentFilter,
  ContentQueryValue,
  ContentSort,
  ContentWindowRequest,
} from "@notorious/plugins";

/**
 * The longest text one value keeps: a cell is at most 1,000 characters, and nothing a plugin
 * reads past this reaches a window.
 */
export const MAX_QUERY_TEXT = 10_000;

/**
 * One field's value of one row as an index keeps it: the value, and the key it sorts and
 * matches by (text folded to lower case).
 */
export interface IndexedValue {
  readonly value: ContentQueryValue;
  readonly key: string | number | boolean | null;
}

/**
 * `value` as a query reads it: a string capped at `MAX_QUERY_TEXT`, a finite number, a boolean,
 * or `null` for anything else, a plugin's hostile answer included.
 */
export function queryValue(value: unknown): ContentQueryValue {
  if (typeof value === "string") {
    return value.length > MAX_QUERY_TEXT ? value.slice(0, MAX_QUERY_TEXT) : value;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return typeof value === "boolean" ? value : null;
}

/**
 * `value` as an index keeps it.
 */
export function indexedValue(value: unknown): IndexedValue {
  const read = queryValue(value);
  return { value: read, key: typeof read === "string" ? read.toLowerCase() : read };
}

/**
 * Whether a key is empty: no value, or an empty text.
 */
function isEmpty(key: IndexedValue["key"]): boolean {
  return key === null || key === "";
}

/**
 * The rank of a key's kind, so values of different kinds order the same everywhere.
 */
function kindRank(key: string | number | boolean): number {
  if (typeof key === "number") return 0;
  return typeof key === "boolean" ? 1 : 2;
}

/**
 * Compares two keys ascending, empties last: below zero when `left` comes first.
 */
export function compareKeys(left: IndexedValue["key"], right: IndexedValue["key"]): number {
  const leftEmpty = isEmpty(left);
  const rightEmpty = isEmpty(right);
  if (leftEmpty || rightEmpty) return leftEmpty === rightEmpty ? 0 : leftEmpty ? 1 : -1;
  if (left === null || right === null) return 0;
  const byKind = kindRank(left) - kindRank(right);
  if (byKind !== 0) return byKind;
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * The key a filter compares against.
 */
function filterKey(filter: ContentFilter): IndexedValue["key"] {
  return indexedValue(filter.value ?? null).key;
}

/**
 * Whether a row's key passes one filter.
 */
export function passesFilter(key: IndexedValue["key"], filter: ContentFilter): boolean {
  // Each operator reads the folded key, so a text filter never minds case.
  const target = filterKey(filter);
  switch (filter.operator) {
    case "empty":
      return isEmpty(key);
    case "notEmpty":
      return !isEmpty(key);
    case "equals":
      return key === target;
    case "notEquals":
      return key !== target;
    case "contains":
      return key !== null && target !== null && String(key).includes(String(target));
    case "greater":
    case "less": {
      if (isEmpty(key) || isEmpty(target) || key === null || target === null) return false;
      if (kindRank(key) !== kindRank(target)) return false;
      return filter.operator === "greater" ? key > target : key < target;
    }
  }
}

/**
 * The fields a request sorts or filters by, each once.
 */
export function indexedFields(request: ContentWindowRequest): readonly string[] {
  const fields = [...(request.sort ?? []), ...(request.filter ?? [])].map((each) => each.field);
  return [...new Set(fields)];
}

/**
 * A request's order as one string: its sorts and filters, never its window, so every window of
 * one view shares one ordered list.
 */
export function orderSignature(request: ContentWindowRequest): string {
  return JSON.stringify([request.sort ?? [], request.filter ?? []]);
}

/**
 * A comparator of row ids by `sorts`, then by each row's place in the unsorted order.
 */
export function rowComparator(
  sorts: readonly ContentSort[],
  keyOf: (field: string, row: string) => IndexedValue["key"],
  place: ReadonlyMap<string, number>,
): (left: string, right: string) => number {
  return (left, right) => {
    for (const sort of sorts) {
      const leftKey = keyOf(sort.field, left);
      const rightKey = keyOf(sort.field, right);
      const order = compareKeys(leftKey, rightKey);
      if (order === 0) continue;
      // Empties stay last when a sort runs descending.
      const empty = isEmpty(leftKey) || isEmpty(rightKey);
      return sort.descending && !empty ? -order : order;
    }
    return (place.get(left) ?? 0) - (place.get(right) ?? 0);
  };
}

/**
 * A comparator of positions in the unsorted rows by `sorts`, whose keys are read once into
 * `columns` (one list a sort, a key to each position): the same order as `rowComparator`, with a
 * tie falling back to the position itself, which is the row's place in the unsorted order. A
 * sort of 50,000 rows then compares lists, not the maps a row's key is looked up in (#2009).
 */
export function positionComparator(
  sorts: readonly ContentSort[],
  columns: readonly (readonly IndexedValue["key"][])[],
): (left: number, right: number) => number {
  return (left, right) => {
    for (let at = 0; at < sorts.length; at++) {
      const column = columns[at];
      const sort = sorts[at];
      const leftKey = column?.[left] ?? null;
      const rightKey = column?.[right] ?? null;
      const order = compareKeys(leftKey, rightKey);
      if (order === 0) continue;
      // Empties stay last when a sort runs descending.
      const empty = isEmpty(leftKey) || isEmpty(rightKey);
      return sort?.descending === true && !empty ? -order : order;
    }
    return left - right;
  };
}

/**
 * Where `row` goes in `sorted` by `compare`: the first place whose row comes after it.
 */
export function insertionPoint(
  sorted: readonly string[],
  row: string,
  compare: (left: string, right: string) => number,
): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const at = sorted[middle];
    if (at !== undefined && compare(at, row) <= 0) low = middle + 1;
    else high = middle;
  }
  return low;
}
