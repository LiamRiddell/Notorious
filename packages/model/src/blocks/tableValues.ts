/**
 * @module
 * What a table's cells mean (#1250, ADR-0331): whether a cell's text fits its column's type,
 * what a person or an agent typed made into the text a cell stores, the text a cell shows and is
 * exported as, how two cells compare, whether a cell passes a filter, and the rows a table shows
 * in its view's order, filtered and grouped. Every function is pure and reads only the table it
 * is given, so the board, the canvas, the app and the exports all read a table the same way.
 *
 * A cell is stored as plain text whatever its column's type, so changing a column's type never
 * loses what its cells hold: a cell that does not fit its type is shown as it is, marked, and
 * exported as it is.
 */
import {
  MAX_PERSON_NAME,
  readHref,
  type TableColumn,
  type TableData,
  type TableEdit,
  type TableFilter,
  type TableRow,
  type TableSpecification,
} from "@notorious/protocol";

/**
 * The text a number cell stores: an optional minus, digits with an optional fraction, and an
 * optional exponent.
 */
export const NUMBER_CELL = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * The text a date cell stores: a calendar date as `YYYY-MM-DD`.
 */
export const DATE_CELL = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Whether `value` is a real calendar date written as `YYYY-MM-DD`, from year 1 to 9999.
 */
export function isCalendarDate(value: string): boolean {
  const parts = DATE_CELL.exec(value);
  if (parts === null) return false;
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  // The last day of the month, read from the day before the first of the next one.
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= last;
}

/**
 * Whether `value` is a line of text with nothing a line holds no place for.
 */
function isOneLine(value: string): boolean {
  return !/[\r\n\u2028\u2029]/.test(value);
}

/**
 * Why `value` does not fit `column`'s type, or null when it does. Empty text fits every type: it
 * is an empty cell.
 */
export function cellProblem(column: TableColumn, value: string): string | null {
  if (value === "") return null;
  switch (column.type) {
    case "text":
      return null;
    case "number":
      return NUMBER_CELL.test(value) && Number.isFinite(Number(value))
        ? null
        : "a number cell holds a number such as 12 or -3.5";
    case "date":
      return isCalendarDate(value) ? null : "a date cell holds a date written as YYYY-MM-DD";
    case "choice":
      return (column.choices ?? []).some((choice) => choice.id === value)
        ? null
        : "a choice cell holds one of its column's choices";
    case "person":
      return value.length <= MAX_PERSON_NAME && isOneLine(value) && value.trim() === value
        ? null
        : `a person cell holds a name of at most ${MAX_PERSON_NAME} characters on one line`;
    case "link":
      return readHref(value) === value ? null : "a link cell holds a web or email address";
  }
}

/**
 * Whether `value` fits `column`'s type.
 */
export function cellFits(column: TableColumn, value: string): boolean {
  return cellProblem(column, value) === null;
}

/**
 * A number as a person types it made into the text a number cell stores: spaces, commas and
 * underscores between digits taken out, and a leading plus dropped. Undefined for text that is
 * no number.
 */
function typedNumber(typed: string): string | undefined {
  const plain = typed.replace(/(?<=\d)[\s,_](?=\d)/g, "").replace(/^\+/, "");
  return NUMBER_CELL.test(plain) && Number.isFinite(Number(plain)) ? plain : undefined;
}

/**
 * What a person or an agent typed into a cell of `column`, made into the text the cell stores:
 * trimmed, a number without its separators, a choice by its name (any case) or its id, and an
 * address as `readHref` keeps it. Empty text is an empty cell. Undefined for text that cannot be
 * the column's type, which the caller refuses by name.
 */
export function typedCell(column: TableColumn, typed: string): string | undefined {
  const value = column.type === "text" ? typed : typed.trim();
  if (value === "") return "";
  switch (column.type) {
    case "text":
      return value;
    case "number":
      return typedNumber(value);
    case "date":
      return isCalendarDate(value) ? value : undefined;
    case "choice": {
      const named = value.toLowerCase();
      const choice = (column.choices ?? []).find((each) =>
        each.id === value || each.name.trim().toLowerCase() === named
      );
      return choice?.id;
    }
    case "person":
      return cellFits(column, value) ? value : undefined;
    case "link":
      return readHref(value);
  }
}

/**
 * The text a cell shows and every export writes: a choice by its name (empty for a choice its
 * column no longer offers), and anything else as it is stored.
 */
export function cellText(column: TableColumn, value: string): string {
  if (column.type !== "choice" || value === "") return value;
  return (column.choices ?? []).find((choice) => choice.id === value)?.name ?? "";
}

/**
 * Text compared the same way on every replica: by letters before case, numbers in text by their
 * value ("item 2" before "item 10"), in one fixed locale.
 */
const COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * How two non-empty cells of `column` that both fit its type compare: numbers by value, dates
 * in time, choices in the column's order of choices, and text by letters.
 */
function compareFitting(column: TableColumn, left: string, right: string): number {
  switch (column.type) {
    case "number":
      return Number(left) - Number(right);
    case "date":
      return left < right ? -1 : left > right ? 1 : 0;
    case "choice": {
      const order = (column.choices ?? []).map((choice) => choice.id);
      return order.indexOf(left) - order.indexOf(right);
    }
    default:
      return COLLATOR.compare(left, right);
  }
}

/**
 * How two cells of `column` compare when sorted ascending: an empty cell after every other, a
 * cell that does not fit its type after every one that does (compared by its text), and the rest
 * by their type.
 */
export function compareCells(column: TableColumn, left: string, right: string): number {
  if (left === "" || right === "") return left === right ? 0 : left === "" ? 1 : -1;
  const leftFits = cellFits(column, left);
  const rightFits = cellFits(column, right);
  if (leftFits !== rightFits) return leftFits ? -1 : 1;
  if (!leftFits) return COLLATOR.compare(left, right);
  return compareFitting(column, left, right);
}

/**
 * Whether a cell of `column` holding `value` passes `filter`. `contains`, `is` and `isNot` read
 * the text the cell shows without case (a choice by its name); `above` and `below` compare as
 * the column sorts, and a cell or a filter value that is empty or does not fit is never above or
 * below anything.
 */
export function filterPasses(column: TableColumn, value: string, filter: TableFilter): boolean {
  const shown = cellText(column, value).toLowerCase();
  const wanted = (filter.value ?? "").trim();
  switch (filter.test) {
    case "empty":
      return value === "";
    case "notEmpty":
      return value !== "";
    case "contains":
      return shown.includes(wanted.toLowerCase());
    case "is":
      return COLLATOR.compare(shown, wanted) === 0;
    case "isNot":
      return COLLATOR.compare(shown, wanted) !== 0;
    case "above":
    case "below": {
      const typed = typedCell(column, wanted);
      if (value === "" || typed === undefined || typed === "" || !cellFits(column, value)) {
        return false;
      }
      const order = compareFitting(column, value, typed);
      return filter.test === "above" ? order > 0 : order < 0;
    }
  }
}

/**
 * A table's columns by id, so an id from outside never reads an inherited property.
 */
export function columnsById(table: Pick<TableData, "columns">): ReadonlyMap<string, TableColumn> {
  return new Map(table.columns.map((column) => [column.id, column]));
}

/**
 * The text a row's cell under `column` holds, or "" for none.
 */
export function rowCell(row: TableRow, column: string): string {
  return Object.hasOwn(row.cells, column) ? row.cells[column] ?? "" : "";
}

/**
 * One group of the rows a table shows: the value they share (its text as stored, "" for the
 * rows whose cell is empty), the text its heading shows, and its rows in order.
 */
export interface ShownGroup {
  readonly value: string;
  readonly label: string;
  readonly rows: readonly TableRow[];
}

/**
 * The rows a table shows: the groups in order, a single group with an empty label when the view
 * groups by nothing, and how many rows its filters hide.
 */
export interface ShownRows {
  readonly grouped: boolean;
  readonly groups: readonly ShownGroup[];
  readonly hidden: number;
}

/**
 * The rows that pass every filter of the table's view; a filter naming a column the table no
 * longer has passes every row.
 */
function filteredRows(table: TableData, columns: ReadonlyMap<string, TableColumn>): TableRow[] {
  const filters = table.view?.filters ?? [];
  return table.rows.filter((row) =>
    filters.every((filter) => {
      const column = columns.get(filter.column);
      return column === undefined || filterPasses(column, rowCell(row, filter.column), filter);
    })
  );
}

/**
 * Rows in the view's sort, a tie (and every row when there is no sort, or its column is gone)
 * kept in the table's own order.
 */
function sortedRows(
  table: TableData,
  rows: TableRow[],
  columns: ReadonlyMap<string, TableColumn>,
): TableRow[] {
  const sort = table.view?.sort;
  const column = sort === undefined ? undefined : columns.get(sort.column);
  if (sort === undefined || column === undefined) return rows;
  const sign = sort.direction === "descending" ? -1 : 1;
  return rows.toSorted((left, right) => {
    const leftValue = rowCell(left, column.id);
    const rightValue = rowCell(right, column.id);
    // Empty cells stay last whichever way the sort goes.
    if (leftValue === "" || rightValue === "") {
      return compareCells(column, leftValue, rightValue);
    }
    return sign * compareCells(column, leftValue, rightValue);
  });
}

/**
 * The rows each table read shows, kept by the table's data: a table's data is never changed in
 * place (every change makes new data), so its card, its toolbar and its menus all read one
 * working out of the rows of a thousand-row table a change (#1410).
 */
const SHOWN = new WeakMap<TableData, ShownRows>();

/**
 * The rows a table shows (#1250): those its filters pass, in its sort, and in a group for each
 * value of the column it is grouped by. Groups follow the column's order (a choice column's
 * order of choices), the group of empty cells last. A view naming a column the table no longer
 * has is read as if it named none. Worked out once for each table's data.
 */
export function shownRows(table: TableData): ShownRows {
  const known = SHOWN.get(table);
  if (known !== undefined) return known;
  const shown = workedOutRows(table);
  SHOWN.set(table, shown);
  return shown;
}

/**
 * The rows a table shows, worked out afresh.
 */
function workedOutRows(table: TableData): ShownRows {
  // The rows its filters pass, in its sort; then, when it is grouped, a group for each value.
  const columns = columnsById(table);
  const passing = filteredRows(table, columns);
  const hidden = table.rows.length - passing.length;
  const rows = sortedRows(table, passing, columns);
  const groupId = table.view?.group;
  const column = groupId === undefined ? undefined : columns.get(groupId);
  if (column === undefined) {
    return { grouped: false, groups: [{ value: "", label: "", rows }], hidden };
  }
  const byValue = new Map<string, TableRow[]>();
  for (const row of rows) {
    const value = rowCell(row, column.id);
    const members = byValue.get(value) ?? [];
    members.push(row);
    byValue.set(value, members);
  }
  const values = [...byValue.keys()].toSorted((left, right) => compareCells(column, left, right));
  return {
    grouped: true,
    groups: values.map((value) => ({
      value,
      label: cellText(column, value),
      rows: byValue.get(value) ?? [],
    })),
    hidden,
  };
}

/**
 * The picture file a row shows as its card's cover, or undefined for none: the file marked as
 * its cover.
 */
export function rowCover(row: TableRow): NonNullable<TableRow["files"]>[number] | undefined {
  return row.files?.find((file) => file.cover === true);
}

/**
 * An empty table: no columns, no rows and the default view.
 */
export const EMPTY_TABLE: TableData = Object.freeze({
  columns: Object.freeze([]),
  rows: Object.freeze([]),
});

/**
 * A view copied into lists of its own, as an edit carries it.
 */
function copyView(view: NonNullable<TableData["view"]>): NonNullable<TableSpecification["view"]> {
  return {
    ...(view.sort === undefined ? {} : { sort: { ...view.sort } }),
    ...(view.filters === undefined ? {} : { filters: view.filters.map((each) => ({ ...each })) }),
    ...(view.group === undefined ? {} : { group: view.group }),
    ...(view.layout === undefined ? {} : { layout: view.layout }),
  };
}

/**
 * A column copied with a list of choices of its own.
 */
function copyColumn(column: TableColumn): TableSpecification["columns"][number] {
  const { choices, ...rest } = column;
  return {
    ...rest,
    ...(choices === undefined ? {} : { choices: choices.map((choice) => ({ ...choice })) }),
  };
}

/**
 * A row copied with cells and files of its own.
 */
function copyRow(row: TableRow): TableSpecification["rows"][number] {
  const { files, cells, ...rest } = row;
  return {
    ...rest,
    cells: { ...cells },
    ...(files === undefined ? {} : { files: files.map((file) => ({ ...file })) }),
  };
}

/**
 * A table's data copied whole into lists of its own, as an add edit carries it: every column, its
 * choices, every row, its cells and its files, and the view.
 */
export function copyTable(table: TableData): TableSpecification {
  const view = liveView(table);
  return {
    columns: table.columns.map(copyColumn),
    rows: table.rows.map(copyRow),
    ...(view === undefined ? {} : { view: copyView(view) }),
  };
}

/**
 * The table's view without the parts that name a column the table no longer has (#1410): a sort
 * or a group by a removed column, and its filters. Such a part is read as none (`shownRows`),
 * so leaving it out shows the same rows, and a copy, an undo or a change of the view built from
 * it names only columns the board finds. The same view while it names none.
 */
export function liveView(table: Pick<TableData, "columns" | "view">): TableData["view"] {
  const view = table.view;
  if (view === undefined) return undefined;
  const has = (id: string) => table.columns.some((column) => column.id === id);
  const filters = view.filters?.filter((filter) => has(filter.column));
  const sortGone = view.sort !== undefined && !has(view.sort.column);
  const groupGone = view.group !== undefined && !has(view.group);
  if (!sortGone && !groupGone && filters?.length === view.filters?.length) return view;
  const { sort, group, filters: _filters, ...rest } = view;
  return {
    ...rest,
    ...(sort === undefined || sortGone ? {} : { sort }),
    ...(group === undefined || groupGone ? {} : { group }),
    ...(filters === undefined || filters.length === 0 ? {} : { filters }),
  };
}

/**
 * Items in order of their stacking key, then of their id, as the board reads them.
 */
function inOrder<T extends { readonly id: string; readonly order: string }>(items: T[]): T[] {
  return items.toSorted((left, right) =>
    left.order === right.order
      ? (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
      : (left.order < right.order ? -1 : 1)
  );
}

/**
 * A row with `cells` written over its own, an empty one taken away.
 */
function withCells(row: TableRow, cells: Readonly<Record<string, string>>): TableRow {
  const merged: Record<string, string> = { ...row.cells };
  for (const [column, value] of Object.entries(cells)) {
    if (value === "") delete merged[column];
    else merged[column] = value;
  }
  return { ...row, cells: merged };
}

/**
 * The table after a column is set whole, with the cells the edit writes for it.
 */
function withColumn(table: TableData, edit: Extract<TableEdit, { change: "column" }>): TableData {
  const others = table.columns.filter((column) => column.id !== edit.column.id);
  const cells = edit.cells ?? {};
  const rows = table.rows.map((row) =>
    Object.hasOwn(cells, row.id) ? withCells(row, { [edit.column.id]: cells[row.id] ?? "" }) : row
  );
  return { ...table, columns: inOrder([...others, edit.column]), rows };
}

/**
 * The table after a row is added or moved, with the cells and files the edit writes for it.
 */
function withRow(table: TableData, edit: Extract<TableEdit, { change: "row" }>): TableData {
  const before = table.rows.find((row) => row.id === edit.row);
  const base: TableRow = { ...(before ?? { id: edit.row, cells: {} }), order: edit.order };
  const placed = withCells(base, edit.cells ?? {});
  const row = edit.files === undefined ? placed : { ...placed, files: edit.files };
  const others = table.rows.filter((each) => each.id !== edit.row);
  return { ...table, rows: inOrder([...others, row]) };
}

/**
 * The table with `change` made to the row `id`, every other row as it was.
 */
function withRowChanged(
  table: TableData,
  id: string,
  change: (row: TableRow) => TableRow,
): TableData {
  return { ...table, rows: table.rows.map((row) => row.id === id ? change(row) : row) };
}

/**
 * The table as it reads after `edit`, worked out without the board and without its checks: what
 * a command sizes a table by before the board applies its edits, and what a card shows while
 * they travel. An edit naming a row or a column the table lacks changes nothing it does not add.
 */
export function withTableChange(table: TableData, edit: TableEdit): TableData {
  // Each change is worked out as the board applies it (tableStore.ts), without its checks.
  switch (edit.change) {
    case "column":
      return withColumn(table, edit);
    case "columnRemove":
      return {
        ...table,
        columns: table.columns.filter((column) => column.id !== edit.column),
        rows: table.rows.map((row) => withCells(row, { [edit.column]: "" })),
      };
    case "row":
      return withRow(table, edit);
    case "rowRemove":
      return { ...table, rows: table.rows.filter((row) => row.id !== edit.row) };
    case "cell":
      return withRowChanged(
        table,
        edit.row,
        (row) => withCells(row, { [edit.column]: edit.value ?? "" }),
      );
    case "view":
      return { ...table, view: edit.view };
    case "files":
      return withRowChanged(table, edit.row, (row) => ({ ...row, files: edit.files }));
  }
}
