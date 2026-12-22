/**
 * @module
 * A table's layout and its stored data's readers (#1250, ADR-0331): the heights and widths its
 * grid and its cards are laid out by, the size that fits its rows, the data a block holds, a
 * column's name and where an export writes a row's files. They are the core's, read by the
 * table's commands, the cell editor, the export and the search whatever the tables plugin's
 * switch; the table's definition and its Markdown, CSV and JSON Canvas writers are the tables
 * plugin's (`@notorious/plugin-tables`, ADR-0368). Its data is its `table` (`@notorious/protocol`'s
 * `TABLE_DATA`), kept in the board's CRDT part by part (tableStore.ts).
 */
import {
  DEFAULT_COLUMN_WIDTH,
  isPictureAsset,
  type TableColumn,
  type TableData,
  type TableLayout,
} from "@notorious/protocol";
import type { Size } from "./definition.ts";
import { IMAGE_FOLDER } from "./picture.ts";
import { columnsById, EMPTY_TABLE, shownRows } from "./tableValues.ts";

/**
 * The height of a table's title bar, in board units.
 */
export const TABLE_TITLE_HEIGHT = 44;

/**
 * The height of a table's row of column names, in board units.
 */
export const TABLE_HEADER_HEIGHT = 36;

/**
 * The height of each row of a table's grid, in board units.
 */
export const TABLE_ROW_HEIGHT = 36;

/**
 * The height of each group's heading, in board units.
 */
export const TABLE_GROUP_HEIGHT = 32;

/**
 * The height of the row at a table's foot, in board units.
 */
export const TABLE_FOOTER_HEIGHT = 32;

/**
 * The width of a row's card in the cards layout, in board units.
 */
export const TABLE_CARD_WIDTH = 220;

/**
 * The height of a row's cover on its card, in board units.
 */
export const TABLE_COVER_HEIGHT = 112;

/**
 * The height of each field under a card's cover, in board units.
 */
export const TABLE_CARD_FIELD_HEIGHT = 24;

/**
 * The gap between the cards of the cards layout and around them, in board units.
 */
export const TABLE_CARD_GAP = 12;

/**
 * The most fields a row's card shows under its cover, its first column as its title among them.
 */
export const TABLE_CARD_FIELDS = 4;

/**
 * The size a table starts at: three columns and three rows (`board.table.add`).
 */
export const TABLE_SIZE: Size = Object.freeze({ w: 480, h: 220 });

/**
 * The smallest a table's handles make it.
 */
export const TABLE_MINIMUM: Size = Object.freeze({ w: 240, h: 116 });

/**
 * The layout a table's view shows its rows in.
 */
export function tableLayout(table: Pick<TableData, "view">): TableLayout {
  return table.view?.layout ?? "grid";
}

/**
 * The width a column is drawn at.
 */
export function columnWidth(column: Pick<TableColumn, "width">): number {
  return column.width ?? DEFAULT_COLUMN_WIDTH;
}

/**
 * The width a table's columns take side by side.
 */
export function gridWidth(table: Pick<TableData, "columns">): number {
  return table.columns.reduce((total, column) => total + columnWidth(column), 0);
}

/**
 * Whether any row of a table has a cover, which gives every card of the cards layout its place
 * on top, so the cards line up.
 */
export function tableCovered(table: TableData): boolean {
  return table.rows.some((row) => row.files?.some((file) => file.cover === true));
}

/**
 * How tall a row's card is: its cover when any row of the table has one, then a line per field.
 */
export function tableCardHeight(table: TableData): number {
  const fields = Math.max(1, Math.min(TABLE_CARD_FIELDS, table.columns.length));
  return (tableCovered(table) ? TABLE_COVER_HEIGHT : 0) + fields * TABLE_CARD_FIELD_HEIGHT +
    TABLE_CARD_GAP;
}

/**
 * How many cards fit side by side in a table `width` wide, at least one.
 */
export function cardsAcross(width: number): number {
  const room = Math.max(0, width - TABLE_CARD_GAP);
  return Math.max(1, Math.floor(room / (TABLE_CARD_WIDTH + TABLE_CARD_GAP)));
}

/**
 * The height a table `width` wide needs to show every row its view shows, with each group's
 * heading, its row of names and its foot: what a command that adds or removes rows, or changes
 * the view, resizes it to.
 */
export function tableHeight(table: TableData, width: number): number {
  const shown = shownRows(table);
  const headings = shown.grouped ? shown.groups.length * TABLE_GROUP_HEIGHT : 0;
  if (tableLayout(table) === "cards") {
    const across = cardsAcross(width);
    const lines = shown.groups.reduce(
      (total, group) => total + Math.max(1, Math.ceil(group.rows.length / across)),
      0,
    );
    return TABLE_TITLE_HEIGHT + headings + lines * (tableCardHeight(table) + TABLE_CARD_GAP) +
      TABLE_CARD_GAP;
  }
  const rows = shown.groups.reduce((total, group) => total + group.rows.length, 0);
  return TABLE_TITLE_HEIGHT + TABLE_HEADER_HEIGHT + headings + rows * TABLE_ROW_HEIGHT +
    TABLE_FOOTER_HEIGHT;
}

/**
 * The size that fits a table's columns side by side and every row its view shows, never under
 * its smallest size: what Scale to original size gives it (#78). A table with no columns has its
 * starting size.
 */
export function tableFit(table: TableData): Size {
  if (table.columns.length === 0) return TABLE_SIZE;
  const w = tableLayout(table) === "grid"
    ? Math.max(TABLE_MINIMUM.w, gridWidth(table))
    : Math.max(TABLE_MINIMUM.w, TABLE_CARD_WIDTH * 2 + TABLE_CARD_GAP * 3);
  return { w, h: Math.max(TABLE_MINIMUM.h, tableHeight(table, w)) };
}

/**
 * The data of a block that is a table, or an empty table for one that holds none.
 */
export function tableOf(block: { readonly table?: TableData | undefined }): TableData {
  return block.table ?? EMPTY_TABLE;
}

/**
 * The name a column is written under: its name, or `Column` and its place from 1.
 */
export function columnName(column: TableColumn, at: number): string {
  const name = column.name.trim();
  return name === "" ? `Column ${at + 1}` : name;
}

/**
 * The folder of an export that holds a table row's files that are not pictures; its pictures go
 * in `images/` with every image's (#1411).
 */
export const ROW_FILE_FOLDER = "files";

/**
 * Where an export writes a row's file, from the folder its table's files are written beside:
 * `images/<blob>` for a picture, `files/<blob>` for any other file.
 */
export function rowFilePath(asset: string): string {
  return `${isPictureAsset(asset) ? IMAGE_FOLDER : ROW_FILE_FOLDER}/${asset}`;
}

/**
 * The column a table is grouped by, for words that name it, or undefined for none.
 */
export function groupColumn(table: TableData): TableColumn | undefined {
  const group = table.view?.group;
  return group === undefined ? undefined : columnsById(table).get(group);
}
