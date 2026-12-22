/**
 * @module
 * The edits that undo a `tableEdit` edit (#1250, ADR-0331), read from the table just before the edit
 * is applied: a column or a row comes back whole with its cells and files, a cell to the text it
 * held, a view to the view it was, and a new column or row is taken away again. An edit naming a
 * row or a column the table does not have is undone by nothing: the board refuses it anyway.
 */
import type { Board } from "@notorious/model";
import { copyTable, rowCell } from "@notorious/model/blocks";
import type { BoardOperation, TableData, TableRow } from "@notorious/protocol";

/**
 * A change a `tableEdit` edit carries, as an edit is built from it.
 */
type TableChange = Extract<BoardOperation, { action: "tableEdit" }>["edit"];

/**
 * A `tableEdit` edit of block `id`.
 */
function tableEdit(id: string, edit: TableChange): BoardOperation {
  return { action: "tableEdit", id, edit };
}

/**
 * The cells of `column` the table's rows hold, by row id, each that is not empty.
 */
function columnCells(table: TableData, column: string): Record<string, string> {
  const cells: Record<string, string> = {};
  for (const row of table.rows) {
    const value = rowCell(row, column);
    if (value !== "") cells[row.id] = value;
  }
  return cells;
}

/**
 * What `names` of a row's cells held, by column id, "" for an empty one.
 */
function heldCells(row: TableRow, names: readonly string[]): Record<string, string> {
  const cells: Record<string, string> = {};
  for (const name of names) cells[name] = rowCell(row, name);
  return cells;
}

/**
 * The undo of a column edit: the column as it was with the cells the edit wrote, or its removal
 * when it is new.
 */
function columnInverse(
  id: string,
  table: TableData,
  edit: Extract<TableChange, { change: "column" }>,
): BoardOperation[] {
  const copy = copyTable(table);
  const before = copy.columns.find((column) => column.id === edit.column.id);
  if (before === undefined) {
    return [tableEdit(id, { change: "columnRemove", column: edit.column.id })];
  }
  const rows = Object.keys(edit.cells ?? {});
  const cells: Record<string, string> = {};
  for (const row of table.rows) {
    if (rows.includes(row.id)) cells[row.id] = rowCell(row, before.id);
  }
  return [tableEdit(id, {
    change: "column",
    column: before,
    ...(rows.length === 0 ? {} : { cells }),
  })];
}

/**
 * The undo of a row edit: the row back at its place with the cells and files the edit wrote, or
 * its removal when it is new.
 */
function rowInverse(
  id: string,
  table: TableData,
  edit: Extract<TableChange, { change: "row" }>,
): BoardOperation[] {
  const copy = copyTable(table);
  const before = copy.rows.find((row) => row.id === edit.row);
  if (before === undefined) return [tableEdit(id, { change: "rowRemove", row: edit.row })];
  const names = Object.keys(edit.cells ?? {});
  return [tableEdit(id, {
    change: "row",
    row: before.id,
    order: before.order,
    ...(names.length === 0 ? {} : { cells: heldCells(before, names) }),
    ...(edit.files === undefined ? {} : { files: before.files ?? [] }),
  })];
}

/**
 * The undo of a removal of a column or a row: the part back whole, with every cell it held and,
 * for a row, its files.
 */
function removalInverse(
  id: string,
  table: TableData,
  edit: Extract<TableChange, { change: "columnRemove" | "rowRemove" }>,
): BoardOperation[] {
  const copy = copyTable(table);
  if (edit.change === "columnRemove") {
    const column = copy.columns.find((each) => each.id === edit.column);
    if (column === undefined) return [];
    return [tableEdit(id, { change: "column", column, cells: columnCells(table, column.id) })];
  }
  const row = copy.rows.find((each) => each.id === edit.row);
  if (row === undefined) return [];
  return [tableEdit(id, {
    change: "row",
    row: row.id,
    order: row.order,
    cells: row.cells,
    ...(row.files === undefined ? {} : { files: row.files }),
  })];
}

/**
 * The edits that undo `operation`, a `tableEdit` edit, read from `board` before it is applied.
 */
export function tableInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "tableEdit" }>,
): BoardOperation[] {
  const table = board.block(operation.id)?.table;
  if (table === undefined) return [];
  const { id, edit } = operation;
  // Each change is undone by setting back the part it changed, as the table holds it now.
  switch (edit.change) {
    case "column":
      return columnInverse(id, table, edit);
    case "row":
      return rowInverse(id, table, edit);
    case "columnRemove":
    case "rowRemove":
      return removalInverse(id, table, edit);
    case "cell": {
      const row = table.rows.find((each) => each.id === edit.row);
      if (row === undefined || !table.columns.some((column) => column.id === edit.column)) {
        return [];
      }
      const value = rowCell(row, edit.column);
      return [tableEdit(id, { ...edit, value: value === "" ? null : value })];
    }
    case "view":
      return [tableEdit(id, { change: "view", view: copyTable(table).view ?? {} })];
    case "files": {
      const row = copyTable(table).rows.find((each) => each.id === edit.row);
      return row === undefined ? [] : [tableEdit(id, { ...edit, files: row.files ?? [] })];
    }
  }
}
