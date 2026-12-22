/**
 * @module
 * What a table's cell holds and how it is named for people (#1409): its text, its column, the
 * text its editor opens with, and "Due, row 3". Pure reads of a table, shared by the cells'
 * controller and the card that draws the selected cell, so neither imports the other.
 */
import {
  cellText,
  columnName,
  shownRows,
  type TableCellRef,
  type TableColumn,
  type TableData,
} from "@notorious/model/blocks";
import { translate } from "./tablesWords.ts";

/**
 * The column of a cell, or undefined when it is gone.
 */
export function columnOf(table: TableData, cell: TableCellRef): TableColumn | undefined {
  return table.columns.find((column) => column.id === cell.column);
}

/**
 * The text a cell holds, "" for none or a cell whose row is gone. A prototype name as a column
 * reads only the row's own cell.
 */
export function cellValue(table: TableData, cell: TableCellRef): string {
  const row = table.rows.find((each) => each.id === cell.row);
  if (row === undefined || !Object.hasOwn(row.cells, cell.column)) return "";
  return row.cells[cell.column] ?? "";
}

/**
 * The place of a row among the rows a table shows, in the order its view lists them (the grid's
 * lines, the cards' reading order), from 1; 0 for a row the table does not show.
 */
function rowPlace(table: TableData, row: string): number {
  let place = 0;
  for (const group of shownRows(table).groups) {
    for (const each of group.rows) {
      place += 1;
      if (each.id === row) return place;
    }
  }
  return 0;
}

/**
 * Where a cell is for people: its column's name and its row's place among the rows shown, from 1
 * (0 for a row the table does not show).
 */
export function cellPlace(
  table: TableData,
  cell: TableCellRef,
): { readonly column: string; readonly row: number } {
  const at = table.columns.findIndex((column) => column.id === cell.column);
  const column = table.columns[at];
  return {
    column: column === undefined ? "" : columnName(column, at),
    row: rowPlace(table, cell.row),
  };
}

/**
 * A cell's name for people: "Due, row 3".
 */
export function cellLabel(table: TableData, cell: TableCellRef): string {
  return translate("table.cellLabel", cellPlace(table, cell));
}

/**
 * The text a cell's editor opens with: a choice by its name, anything else as it is stored.
 */
export function editorText(column: TableColumn, value: string): string {
  return column.type === "choice" ? cellText(column, value) : value;
}
