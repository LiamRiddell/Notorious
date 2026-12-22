/**
 * @module
 * A table's rows held from their cards in the cards layout (#1428, ADR-0331), as the grid holds
 * its cells (tableGrid.ts). A held card is a row and one of its fields, so the toolbar's Column,
 * Row and Files read it as they read a held cell: a press on a card holds its row and the field
 * pressed (its first field anywhere else on the card), the keyboard moves between cards keeping
 * the field, and a row opened for editing steps through every one of its fields, the columns past
 * the card's first few among them. Every place is in board units from the table's outer top left
 * corner, as `cardPlaces` gives them, so the card, a press and the keyboard read the same row.
 *
 * ```mermaid
 * flowchart LR
 *   PLACES["cardPlaces: a card per row shown"] --> AT["cardCellAt: the row and field under a point"]
 *   PLACES --> BOX["cardHeldBoxes: the held card and its field's line"]
 *   PLACES --> STEP["steppedCard: arrows, Tab, Home and End between cards"]
 *   COLUMNS["The table's columns"] --> FIELD["steppedField: the next or previous field of an open row"]
 * ```
 */
import type { TableColumn, TableData } from "@notorious/protocol";
import {
  TABLE_CARD_FIELD_HEIGHT,
  TABLE_CARD_FIELDS,
  TABLE_COVER_HEIGHT,
  tableCovered,
  tableLayout,
} from "./tableLayout.ts";
import { type CardPlace, cardPlaces, type TableBox } from "./tableCards.ts";
import { type CellStep, showsCell, type TableCellRef } from "./tableGrid.ts";
import { shownRows } from "./tableValues.ts";

/**
 * The columns a row's card shows as its fields under its cover, its first column as its title.
 */
export function cardFields(table: TableData): readonly TableColumn[] {
  return table.columns.slice(0, TABLE_CARD_FIELDS);
}

/**
 * The line of the `at`th field on a card at `place`, under its cover when the table has covers.
 */
function fieldLine(table: TableData, place: CardPlace, at: number): TableBox {
  const top = place.y + (tableCovered(table) ? TABLE_COVER_HEIGHT : 0);
  return {
    x: place.x,
    y: top + at * TABLE_CARD_FIELD_HEIGHT,
    w: place.w,
    h: TABLE_CARD_FIELD_HEIGHT,
  };
}

/**
 * Whether a point lies in a box.
 */
function inside(box: TableBox, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
}

/**
 * The row whose card lies under a point `x` and `y` board units from the top left corner of a
 * table `width` wide shown as cards, and the field pressed: the column whose line on the card is
 * under the point, or the card's first field for a press on its cover or below its fields. Null
 * for a point off every card, one that is no number, or a table shown as a grid.
 */
export function cardCellAt(
  table: TableData,
  width: number,
  x: number,
  y: number,
): TableCellRef | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const place = cardPlaces(table, width).find((each) => inside(each, x, y));
  const fields = cardFields(table);
  const first = fields[0];
  if (place === undefined || first === undefined) return null;
  const pressed = fields.findIndex((column, at) =>
    column.id !== "" && inside(fieldLine(table, place, at), x, y)
  );
  return { row: place.row.id, column: (fields[pressed] ?? first).id };
}

/**
 * Where the line of field `cell.column` is on row `cell.row`'s card, or null when the table does
 * not show that card or has no such column. A column past the card's first few has no line on the
 * card: its line is the one just under the card, where its editor opens over what is below.
 */
export function cardFieldBox(
  table: TableData,
  width: number,
  cell: TableCellRef,
): TableBox | null {
  const place = cardPlaces(table, width).find((each) => each.row.id === cell.row);
  if (place === undefined || !table.columns.some((column) => column.id === cell.column)) {
    return null;
  }
  const at = cardFields(table).findIndex((column) => column.id === cell.column);
  if (at >= 0) return fieldLine(table, place, at);
  return { x: place.x, y: place.y + place.h, w: place.w, h: TABLE_CARD_FIELD_HEIGHT };
}

/**
 * Where a card is held: its whole box, which is outlined, and the line of the held field, which
 * is marked and holds its editor; null when the table does not show the card or the column.
 */
export function cardHeldBoxes(
  table: TableData,
  width: number,
  cell: TableCellRef,
): { readonly card: TableBox; readonly field: TableBox } | null {
  const place = cardPlaces(table, width).find((each) => each.row.id === cell.row);
  const field = cardFieldBox(table, width, cell);
  if (place === undefined || field === null) return null;
  return { card: { x: place.x, y: place.y, w: place.w, h: place.h }, field };
}

/**
 * Whether a column is one of the first few a card shows; the others are edited under the card.
 */
export function cardShowsColumn(table: TableData, column: string): boolean {
  return cardFields(table).some((each) => each.id === column);
}

/**
 * Whether a table shows a cell in its layout: in the grid, its row passes the filters and its
 * column is there (`showsCell`); in the cards layout, its row's card is shown and its column is
 * one of the table's, among the card's fields or past them.
 */
export function tableShowsCell(table: TableData, cell: TableCellRef): boolean {
  if (tableLayout(table) !== "cards") return showsCell(table, cell);
  if (!table.columns.some((column) => column.id === cell.column)) return false;
  return shownRows(table).groups.some((group) => group.rows.some((row) => row.id === cell.row));
}

/**
 * The card nearest across to `from` among `line`, the cards of one line.
 */
function nearestAcross(line: readonly CardPlace[], from: CardPlace): CardPlace | undefined {
  let best: CardPlace | undefined;
  for (const place of line) {
    if (best === undefined || Math.abs(place.x - from.x) < Math.abs(best.x - from.x)) best = place;
  }
  return best;
}

/**
 * The cards of the line at height `y`.
 */
function lineAt(places: readonly CardPlace[], y: number): CardPlace[] {
  return places.filter((place) => place.y === y);
}

/**
 * The height of the line above `y` (`way` -1) or below it (`way` 1), or undefined at the edge.
 */
function nextLine(places: readonly CardPlace[], y: number, way: -1 | 1): number | undefined {
  let found: number | undefined;
  for (const place of places) {
    const beyond = way < 0 ? place.y < y : place.y > y;
    const closer = found === undefined || (way < 0 ? place.y > found : place.y < found);
    if (beyond && closer) found = place.y;
  }
  return found;
}

/**
 * The card a step lands on from the card at `index` of `places`, held at the cards' edges.
 */
function steppedPlace(
  places: readonly CardPlace[],
  index: number,
  step: CellStep,
): CardPlace | undefined {
  const from = places[index];
  if (from === undefined) return undefined;
  // The cards sharing the line of `from`, and the heights of every line, top to bottom.
  const line = lineAt(places, from.y);
  const lines = [...new Set(places.map((place) => place.y))];
  switch (step) {
    case "left":
    case "previous":
      return places[Math.max(0, index - 1)];
    case "right":
    case "next":
      return places[Math.min(places.length - 1, index + 1)];
    case "up":
    case "down": {
      const y = nextLine(places, from.y, step === "up" ? -1 : 1);
      return y === undefined ? from : nearestAcross(lineAt(places, y), from);
    }
    case "rowStart":
      return line[0];
    case "rowEnd":
      return line.at(-1);
    case "top":
      return nearestAcross(lineAt(places, lines[0] ?? from.y), from);
    case "bottom":
      return nearestAcross(lineAt(places, lines.at(-1) ?? from.y), from);
    case "first":
      return places[0];
    case "last":
      return places.at(-1);
  }
}

/**
 * The card the keyboard moves to from `from` by `step` in a table `width` wide shown as cards,
 * keeping the field held: Left and Right (and Tab) the card before or after it in the view's
 * order, Up and Down the nearest card on the line above or below, Home and End the line's ends,
 * Ctrl with Up or Down the first or last line, Ctrl with Home or End the first or last card; held
 * at the edges. A card no longer shown moves to the first card, and a field no longer there to
 * the first field; null when the table shows no card.
 */
export function steppedCard(
  table: TableData,
  width: number,
  from: TableCellRef,
  step: CellStep,
): TableCellRef | null {
  const places = cardPlaces(table, width);
  const first = table.columns[0];
  if (places.length === 0 || first === undefined) return null;
  const column = table.columns.some((each) => each.id === from.column) ? from.column : first.id;
  const index = places.findIndex((place) => place.row.id === from.row);
  const to = index < 0 ? places[0] : steppedPlace(places, index, step);
  return to === undefined ? null : { row: to.row.id, column };
}

/**
 * How far each step moves through an open row's fields: one on, one back, or none.
 */
const FIELD_STEPS: Readonly<Record<CellStep, -1 | 0 | 1>> = Object.freeze({
  up: -1,
  previous: -1,
  down: 1,
  next: 1,
  left: 0,
  right: 0,
  rowStart: 0,
  rowEnd: 0,
  top: 0,
  bottom: 0,
  first: 0,
  last: 0,
});

/**
 * The field an open row moves to from `cell` when its editor is left with `step`: the next of
 * its columns for Down and Tab (and Enter), the one before for Up and Shift+Tab, across every
 * column of the table, the card's first few and those past them. Null past the first or the last
 * field, for any other step, or for a column no longer there.
 */
export function steppedField(
  table: TableData,
  cell: TableCellRef,
  step: CellStep,
): TableCellRef | null {
  const at = table.columns.findIndex((column) => column.id === cell.column);
  if (at < 0) return null;
  const column = table.columns[at + FIELD_STEPS[step]];
  // A step that is neither forward nor back reads no field, as one past either end does.
  if (FIELD_STEPS[step] === 0) return null;
  return column === undefined ? null : { row: cell.row, column: column.id };
}
