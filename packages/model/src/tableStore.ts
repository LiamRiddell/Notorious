/**
 * @module
 * How a table block keeps its data in the board's CRDT (#1250, ADR-0331). Each part is a plain
 * value under a key of its own on the block's map, so two writers changing different cells,
 * adding rows or attaching files at once both keep their change, and two writing one cell resolve
 * to one value on every replica:
 *
 * | Key | Value |
 * | --- | --- |
 * | `table.c.<column>` | `{ name, type, order, choices?, width? }` |
 * | `table.r.<row>` | the row's stacking key |
 * | `table.v.<row>.<column>` | the cell's text; no key for an empty cell |
 * | `table.f.<row>` | the row's files, in order |
 * | `table.view` | `{ sort?, filters?, group?, layout? }` |
 *
 * A read is lenient: a part that does not read (a hostile or older writer's) is left out, a cell
 * of a row or a column that is gone is ignored, and a view naming a gone column reads without that
 * part. A write is strict, and checks everything before it writes anything. A table that points
 * at its dataset holds no columns here (the dataset owns them, ADR-0477), so its view names
 * columns the board cannot check: it is kept and read as it is, and the reader of the dataset
 * leaves out a part that names a column the dataset no longer holds.
 */
import { LoroMap } from "loro-crdt";
import { check, type Schema } from "@notorious/validation";
import {
  MAX_CELL_TEXT,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  MAX_TABLE_TEXT,
  ROW_FILES,
  type RowFile,
  STACK_KEY_PATTERN,
  TABLE_COLUMN,
  TABLE_DATA,
  TABLE_PART_PATTERN,
  TABLE_VIEW,
  type TableColumn,
  type TableData,
  type TableEdit,
  type TableRow,
  type TableView,
} from "@notorious/protocol";
import { cutWhole } from "./textCut.ts";
import { cellProblem } from "./blocks/tableValues.ts";
import { CONTENT_KEY } from "./blocks/contentPointer.ts";

/**
 * The start every key of a table's data shares.
 */
export const TABLE_KEY_PREFIX = "table.";

/**
 * The starts of a column's, a row's, a cell's and a row's files' keys.
 */
const COLUMN_KEY = "table.c.";
const ROW_KEY = "table.r.";
const CELL_KEY = "table.v.";
const FILES_KEY = "table.f.";

/**
 * The key a table's view is kept under.
 */
export const TABLE_VIEW_KEY = "table.view";

/**
 * The key of a cell.
 */
function cellKey(row: string, column: string): string {
  return `${CELL_KEY}${row}.${column}`;
}

/**
 * What a write refuses with: the board's error, made by the board so this module needs none of
 * its own.
 */
export type TableRefusal = (problem: "missing" | "bad_block", message: string) => Error;

/**
 * The parts of a table's data a block's plain value holds, before they are put in order.
 */
interface StoredParts {
  readonly columns: Map<string, TableColumn>;
  readonly rows: Map<string, string>;
  readonly cells: Map<string, Map<string, string>>;
  readonly files: Map<string, readonly RowFile[]>;
  view: TableView | undefined;
}

/**
 * Reads `value` through `schema`, or undefined when it does not read.
 */
function readPart<T>(schema: Schema<T>, value: unknown): T | undefined {
  const read = check(schema, value);
  return read.ok ? read.value : undefined;
}

/**
 * Notes one key of a block's plain value in `parts` when it is a part of a table that reads.
 */
function notePart(parts: StoredParts, key: string, value: unknown): void {
  if (key === TABLE_VIEW_KEY) {
    parts.view = readPart(TABLE_VIEW, value);
  } else if (key.startsWith(COLUMN_KEY)) {
    const id = key.slice(COLUMN_KEY.length);
    if (!TABLE_PART_PATTERN.test(id) || typeof value !== "object" || value === null) return;
    const column = readPart(TABLE_COLUMN, { ...value, id });
    if (column !== undefined) parts.columns.set(id, column);
  } else if (key.startsWith(ROW_KEY)) {
    const id = key.slice(ROW_KEY.length);
    if (TABLE_PART_PATTERN.test(id) && typeof value === "string" && STACK_KEY_PATTERN.test(value)) {
      parts.rows.set(id, value);
    }
  } else if (key.startsWith(CELL_KEY)) {
    const [row, column, extra] = key.slice(CELL_KEY.length).split(".");
    if (row === undefined || column === undefined || extra !== undefined) return;
    if (typeof value !== "string" || value === "") return;
    const cells = parts.cells.get(row) ?? new Map<string, string>();
    // Two writers within the limit can merge past it; the read cuts on a whole character.
    cells.set(column, cutWhole(value, MAX_CELL_TEXT));
    parts.cells.set(row, cells);
  } else if (key.startsWith(FILES_KEY)) {
    const files = readPart(ROW_FILES, value);
    if (files !== undefined) parts.files.set(key.slice(FILES_KEY.length), files);
  }
}

/**
 * Items ordered by their stacking key, then by id, so every replica reads one order.
 */
function byOrder<T extends { readonly id: string; readonly order: string }>(items: T[]): T[] {
  return items.toSorted((left, right) =>
    left.order < right.order
      ? -1
      : left.order > right.order
      ? 1
      : left.id < right.id
      ? -1
      : left.id > right.id
      ? 1
      : 0
  );
}

/**
 * The view as it reads against the columns the table has: a sort, a group or a filter naming a
 * column that is gone is left out.
 */
function viewAgainst(view: TableView | undefined, has: (id: string) => boolean): TableView {
  if (view === undefined) return {};
  const filters = (view.filters ?? []).filter((filter) => has(filter.column));
  return {
    ...(view.sort !== undefined && has(view.sort.column) ? { sort: view.sort } : {}),
    ...(filters.length > 0 ? { filters } : {}),
    ...(view.group !== undefined && has(view.group) ? { group: view.group } : {}),
    ...(view.layout === undefined || view.layout === "grid" ? {} : { layout: view.layout }),
  };
}

/**
 * A table's data as a block's plain value holds it, read leniently: its columns and rows in
 * order, at most MAX_TABLE_COLUMNS and MAX_TABLE_ROWS of them (the first in order), each row with
 * the cells of the columns read, and the view against those columns. A value holding no table
 * reads as an empty one.
 */
export function storedTableOf(value: unknown): TableData {
  const parts: StoredParts = {
    columns: new Map(),
    rows: new Map(),
    cells: new Map(),
    files: new Map(),
    view: undefined,
  };
  // Every key of the table's is read on its own, so one part that does not read costs only itself.
  if (typeof value === "object" && value !== null) {
    for (const key of Object.keys(value)) {
      if (key.startsWith(TABLE_KEY_PREFIX)) notePart(parts, key, Reflect.get(value, key));
    }
  }
  // Then the columns and rows in order, each row with the cells of the columns that read.
  const columns = byOrder([...parts.columns.values()]).slice(0, MAX_TABLE_COLUMNS);
  const listed = new Set(columns.map((column) => column.id));
  const rows = byOrder([...parts.rows].map(([id, order]) => ({ id, order })))
    .slice(0, MAX_TABLE_ROWS)
    .map((row): TableRow => {
      const cells: Record<string, string> = {};
      for (const [column, text] of parts.cells.get(row.id) ?? []) {
        if (listed.has(column)) cells[column] = text;
      }
      const files = parts.files.get(row.id);
      return { ...row, cells, ...(files === undefined || files.length === 0 ? {} : { files }) };
    });
  const pointed = typeof value === "object" && value !== null &&
    Reflect.get(value, CONTENT_KEY) !== undefined;
  const view = viewAgainst(parts.view, (id) => pointed || listed.has(id));
  return { columns, rows, ...(Object.keys(view).length === 0 ? {} : { view }) };
}

/**
 * The length of every cell of a table's data held in `cells`, by row and column.
 */
function textOf(rows: readonly TableRow[]): number {
  let total = 0;
  for (const row of rows) {
    for (const value of Object.values(row.cells)) total += value.length;
  }
  return total;
}

/**
 * Refuses a table past MAX_TABLE_TEXT characters of cells, by name.
 */
function checkTotal(total: number, refuse: TableRefusal): void {
  if (total > MAX_TABLE_TEXT) {
    throw refuse(
      "bad_block",
      `table: a table holds at most ${MAX_TABLE_TEXT.toLocaleString("en")} characters of cells`,
    );
  }
}

/**
 * A new table's data checked whole: the protocol's shape, each row's cells naming only the
 * table's columns, a view naming only them, and the cells within MAX_TABLE_TEXT. Cells are
 * written as they are, whether or not they fit their column's type, so a copy or an undo keeps
 * exactly what the table held.
 */
export function checkTableData(value: unknown, refuse: TableRefusal): TableData {
  const read = check(TABLE_DATA, value);
  if (!read.ok) {
    throw refuse(
      "bad_block",
      `${read.problem.path.replace(/^value/, "table")} ${read.problem.message}`,
    );
  }
  const table = read.value;
  const listed = new Set(table.columns.map((column) => column.id));
  for (const row of table.rows) {
    const stray = Object.keys(row.cells).find((column) => !listed.has(column));
    if (stray !== undefined) {
      throw refuse("missing", `table: row ${row.id} has a cell in column ${stray}, which it lacks`);
    }
  }
  checkView(table.view, (id) => listed.has(id), refuse);
  checkTotal(textOf(table.rows), refuse);
  return table;
}

/**
 * Writes a checked table's data onto a new block's map.
 */
export function writeTable(block: LoroMap, table: TableData): void {
  for (const column of table.columns) block.set(COLUMN_KEY + column.id, storedColumn(column));
  for (const row of table.rows) {
    block.set(ROW_KEY + row.id, row.order);
    for (const [column, text] of Object.entries(row.cells)) {
      if (text !== "") block.set(cellKey(row.id, column), text);
    }
    if (row.files !== undefined && row.files.length > 0) {
      block.set(FILES_KEY + row.id, row.files.map((file) => ({ ...file })));
    }
  }
  if (table.view !== undefined) writeView(block, table.view);
}

/**
 * A column as its key stores it: everything but its id, which is in the key.
 */
function storedColumn(column: TableColumn): Record<string, unknown> {
  const { id: _id, choices, ...rest } = column;
  return {
    ...rest,
    ...(choices === undefined ? {} : { choices: choices.map((choice) => ({ ...choice })) }),
  };
}

/**
 * Writes a view, or takes the key away for a view that sets nothing.
 */
function writeView(block: LoroMap, view: TableView): void {
  const empty = view.sort === undefined && (view.filters ?? []).length === 0 &&
    view.group === undefined && (view.layout ?? "grid") === "grid";
  if (empty) {
    block.delete(TABLE_VIEW_KEY);
    return;
  }
  block.set(TABLE_VIEW_KEY, JSON.parse(JSON.stringify(view)));
}

/**
 * Refuses a view naming a column the table does not have, with `missing`.
 */
function checkView(
  view: TableView | undefined,
  has: (id: string) => boolean,
  refuse: TableRefusal,
): void {
  if (view === undefined) return;
  const named = [
    ...(view.sort === undefined ? [] : [view.sort.column]),
    ...(view.filters ?? []).map((filter) => filter.column),
    ...(view.group === undefined ? [] : [view.group]),
  ];
  const stray = named.find((id) => !has(id));
  if (stray !== undefined) throw refuse("missing", `table: no column ${stray}`);
}

/**
 * The keys on a block's map that start with `prefix`.
 */
function keysStarting(block: LoroMap, prefix: string): string[] {
  return block.keys().filter((key) => key.startsWith(prefix));
}

/**
 * How many characters the block's cells hold, leaving out the cells `skip` names.
 */
function storedText(block: LoroMap, skip: (key: string) => boolean): number {
  let total = 0;
  for (const key of keysStarting(block, CELL_KEY)) {
    if (skip(key)) continue;
    const value: unknown = block.get(key);
    if (typeof value === "string") total += value.length;
  }
  return total;
}

/**
 * Refuses an edit naming a row the table does not have, with `missing`.
 */
function needRow(block: LoroMap, row: string, refuse: TableRefusal): void {
  if (typeof block.get(ROW_KEY + row) !== "string") throw refuse("missing", `table: no row ${row}`);
}

/**
 * The column `id` as stored, refused with `missing` when the table does not have it.
 */
function needColumn(block: LoroMap, id: string, refuse: TableRefusal): TableColumn {
  const stored: unknown = block.get(COLUMN_KEY + id);
  const column = typeof stored === "object" && stored !== null
    ? readPart(TABLE_COLUMN, { ...stored, id })
    : undefined;
  if (column === undefined) throw refuse("missing", `table: no column ${id}`);
  return column;
}

/**
 * Sets a column whole, adding it when it is new, and writes the cells the edit carries for it.
 */
function setColumn(
  block: LoroMap,
  edit: Extract<TableEdit, { change: "column" }>,
  refuse: TableRefusal,
): void {
  const id = edit.column.id;
  const exists = block.get(COLUMN_KEY + id) !== undefined;
  if (!exists && keysStarting(block, COLUMN_KEY).length >= MAX_TABLE_COLUMNS) {
    throw refuse("bad_block", `table: a table holds at most ${MAX_TABLE_COLUMNS} columns`);
  }
  // Cells of rows the table no longer has stay unwritten: they could never be shown.
  const cells = Object.entries(edit.cells ?? {}).filter(([row]) =>
    typeof block.get(ROW_KEY + row) === "string"
  );
  const replaced = new Set(cells.map(([row]) => cellKey(row, id)));
  const added = cells.reduce((total, [, text]) => total + text.length, 0);
  checkTotal(storedText(block, (key) => replaced.has(key)) + added, refuse);
  block.set(COLUMN_KEY + id, storedColumn(edit.column));
  for (const [row, text] of cells) {
    if (text === "") block.delete(cellKey(row, id));
    else block.set(cellKey(row, id), text);
  }
}

/**
 * Takes a column and its cells away.
 */
function removeColumn(block: LoroMap, id: string, refuse: TableRefusal): void {
  needColumn(block, id, refuse);
  block.delete(COLUMN_KEY + id);
  for (const key of keysStarting(block, CELL_KEY)) {
    if (key.endsWith(`.${id}`)) block.delete(key);
  }
}

/**
 * Adds a row or moves one, and writes the cells and files the edit carries for it. A cell of a
 * column the table no longer has is left unwritten, as it could never be shown.
 */
function setRow(
  block: LoroMap,
  edit: Extract<TableEdit, { change: "row" }>,
  refuse: TableRefusal,
): void {
  const exists = typeof block.get(ROW_KEY + edit.row) === "string";
  const files = edit.files === undefined ? undefined : checkFiles(edit.files, refuse);
  if (!exists && keysStarting(block, ROW_KEY).length >= MAX_TABLE_ROWS) {
    throw refuse("bad_block", `table: a table holds at most ${MAX_TABLE_ROWS} rows`);
  }
  const cells = Object.entries(edit.cells ?? {}).filter(([column]) =>
    block.get(COLUMN_KEY + column) !== undefined
  );
  const replaced = new Set(cells.map(([column]) => cellKey(edit.row, column)));
  const added = cells.reduce((total, [, text]) => total + text.length, 0);
  checkTotal(storedText(block, (key) => replaced.has(key)) + added, refuse);
  block.set(ROW_KEY + edit.row, edit.order);
  for (const [column, text] of cells) {
    if (text === "") block.delete(cellKey(edit.row, column));
    else block.set(cellKey(edit.row, column), text);
  }
  if (files !== undefined) setFiles(block, edit.row, files);
}

/**
 * Takes a row away with its cells and its files.
 */
function removeRow(block: LoroMap, row: string, refuse: TableRefusal): void {
  needRow(block, row, refuse);
  block.delete(ROW_KEY + row);
  block.delete(FILES_KEY + row);
  for (const key of keysStarting(block, `${CELL_KEY}${row}.`)) block.delete(key);
}

/**
 * Sets one cell, or empties it with null or "". The text must fit the column's type.
 */
function setCell(
  block: LoroMap,
  edit: Extract<TableEdit, { change: "cell" }>,
  refuse: TableRefusal,
): void {
  needRow(block, edit.row, refuse);
  const column = needColumn(block, edit.column, refuse);
  const key = cellKey(edit.row, edit.column);
  if (edit.value === null || edit.value === "") {
    block.delete(key);
    return;
  }
  const problem = cellProblem(column, edit.value);
  if (problem !== null) {
    throw refuse("bad_block", `table: column ${column.id} is ${column.type}: ${problem}`);
  }
  checkTotal(storedText(block, (other) => other === key) + edit.value.length, refuse);
  block.set(key, edit.value);
}

/**
 * A row's files checked whole: at most MAX_ROW_FILES, each naming a blob inside `blobs/`, at most
 * one of them the cover and that one a picture. Refused with `bad_block` naming what is wrong.
 */
function checkFiles(files: unknown, refuse: TableRefusal): readonly RowFile[] {
  const read = check(ROW_FILES, files);
  if (!read.ok) {
    throw refuse(
      "bad_block",
      `${read.problem.path.replace(/^value/, "files")} ${read.problem.message}`,
    );
  }
  return read.value;
}

/**
 * Sets a row's files whole, or takes them away with an empty list.
 */
function setFiles(block: LoroMap, row: string, files: readonly RowFile[]): void {
  if (files.length === 0) block.delete(FILES_KEY + row);
  else block.set(FILES_KEY + row, files.map((file) => ({ ...file })));
}

/**
 * Applies one checked change to a table's data on its block's map. Refused with `missing` for a
 * row or a column the table does not have, and `bad_block` for a cell that does not fit its
 * column's type, a table past its limits or a malformed change.
 */
export function editTable(block: LoroMap, edit: TableEdit, refuse: TableRefusal): void {
  switch (edit.change) {
    case "column":
      return setColumn(block, edit, refuse);
    case "columnRemove":
      return removeColumn(block, edit.column, refuse);
    case "row":
      return setRow(block, edit, refuse);
    case "rowRemove":
      return removeRow(block, edit.row, refuse);
    case "cell":
      return setCell(block, edit, refuse);
    case "view":
      // A table that points at its dataset names the dataset's columns, which the block lacks.
      checkView(
        edit.view,
        (id) => block.get(CONTENT_KEY) !== undefined || block.get(COLUMN_KEY + id) !== undefined,
        refuse,
      );
      return writeView(block, edit.view);
    case "files":
      needRow(block, edit.row, refuse);
      return setFiles(block, edit.row, checkFiles(edit.files, refuse));
  }
}
