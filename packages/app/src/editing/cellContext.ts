/**
 * @module
 * Where a table's card finds the board's cells (#1409): the board screen, and the Storybook
 * harness as it does, put the board's cells here (`TableCells` in
 * packages/app/src/editing/tableCells.ts), and a card draws the selected cell and its editor from
 * them. A card drawn with none (a picture, a peek) draws no cell. This file holds the part of the
 * cells a card talks to, so the kind's view names nothing outside its folder.
 */
import { createContext } from "react";
import type { CellStep, TableCellRef, TableColumnType } from "@notorious/model/blocks";

/**
 * How an edit of a cell opens: its text with the caret at its end, its text selected whole (an
 * input method's first press, whose composition then replaces it), or replaced by what was typed.
 */
export type CellEntry = "end" | "select-all" | "replace";

/**
 * The cell's editor as the cells drive it: a text field (an `input` or a `textarea`), or a
 * test's stand-in for one.
 */
export interface CellField {
  value: string;
  readonly selectionStart: number | null;
  readonly selectionEnd: number | null;
  setSelectionRange(start: number, end: number): void;
  focus(options?: { preventScroll?: boolean }): void;
}

/**
 * An editor open on the held cell, as its editor draws it.
 */
export interface CellEditing {
  /**
   * The edit's session id, also the group its changes carry.
   */
  readonly session: string;
  readonly entry: CellEntry;
  /**
   * The text the editor opens with: the cell's, a kept draft, or the key typed.
   */
  readonly text: string;
  /**
   * Whether the text typed waits, since it does not read as its column's type yet.
   */
  readonly waiting: boolean;
}

/**
 * The cell held now: its table, the cell, and its editor when one is open.
 */
export interface HeldCell {
  readonly table: string;
  readonly cell: TableCellRef;
  readonly editing: CellEditing | null;
}

/**
 * What a key pressed in a cell's field does: nothing the field keeps (null), text put in at the
 * caret (a line, today's date), or the edit ended by the cells (kept and moved, or put back).
 */
export type FieldKey = { readonly kind: "insert"; readonly text: string } | {
  readonly kind: "ended";
} | null;

/**
 * The board's cells as a table's card and its editors use them.
 */
export interface CellSource {
  subscribe(listener: () => void): () => void;
  /**
   * The cell held now, the same object while nothing about it changed.
   */
  current(): HeldCell | null;
  /**
   * Whether table `id` is held with the board too far out to read its cells.
   */
  drawsFar(id: string): boolean;
  /**
   * The open editor's field and the element around it came to the page, or left it with null.
   */
  attach(session: string, field: CellField | null, surface: Element | null): void;
  /**
   * The field's text is now `value`; false when it was refused and the field shows `shown` again.
   */
  typed(session: string, value: string): boolean;
  /**
   * The text the field shows now.
   */
  shown(session: string): string | null;
  /**
   * An input method's composition began or ended in the field.
   */
  composing(session: string, composing: boolean): void;
  /**
   * A choice was picked: its id, or "" for no value, kept, the selection moved by `step`.
   */
  choose(session: string, choice: string, step?: CellStep): void;
  /**
   * A key pressed in the field of a cell of `type`, as the page sent it.
   */
  fieldKey(session: string, event: unknown, type: TableColumnType): FieldKey;
}

/**
 * The board's cells, or null where no board edits them.
 */
export const TableCellsContext = createContext<CellSource | null>(null);

/**
 * The id of the toolbar section of a table's selected cell (the tables plugin's tableToolbar.tsx).
 */
export const TABLE_CELL_SECTION_ID = "table.cell";

/**
 * The popup a press on a column's name opens: the Column menu's, as the bar names a popover's
 * popup (`popover-<section>.<control>`, toolbarCells.tsx).
 */
export const COLUMN_MENU_POPUP = `popover-${TABLE_CELL_SECTION_ID}.column`;
