/**
 * @module
 * Where a table's rows sit on its card in either layout (#1411, ADR-0331): each row's card in the
 * cards layout, with its cover on top, and each row's line in the grid. The canvas draws the
 * cards and their covers from these places, the page reads the row under a drop from them, and
 * both agree on where each row is. Every place is in board units from the table's outer top left
 * corner. A table's places are worked out once for its data and width, so a frame that draws a
 * thousand cards' covers reads them, never lays them out again.
 *
 * ```mermaid
 * flowchart LR
 *   TABLE["The table, its view and its width"] --> CARDS["cardPlaces: a card per row shown"]
 *   TABLE --> GRID["gridPlaces: a line per row shown"]
 *   CARDS & GRID --> AT["rowAt: the row under a point"]
 *   CARDS & GRID --> BOX["rowBox: where a row is outlined"]
 *   CARDS --> COVER["coverBox: where its cover is drawn"]
 * ```
 */
import type { TableData, TableRow } from "@notorious/protocol";
import {
  cardsAcross,
  gridWidth,
  TABLE_CARD_GAP,
  TABLE_CARD_WIDTH,
  TABLE_COVER_HEIGHT,
  TABLE_GROUP_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_TITLE_HEIGHT,
  tableCardHeight,
  tableLayout,
} from "./tableLayout.ts";
import { gridPlaces, TABLE_BORDER_WIDTH } from "./tableGrid.ts";
import { shownRows } from "./tableValues.ts";

/**
 * A box on a table's card, in board units from its outer top left corner.
 */
export interface TableBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * One row's card in the cards layout: the row and its box.
 */
export interface CardPlace extends TableBox {
  readonly row: TableRow;
}

/**
 * The places last worked out for each table's data, with the width they were worked out for.
 */
const CARD_PLACES = new WeakMap<
  TableData,
  { readonly width: number; readonly places: readonly CardPlace[] }
>();

/**
 * Lays out the cards of the rows a table shows, `width` wide: side by side as many as fit, a
 * line after another, each group under its heading, as the card draws them.
 */
function layCards(table: TableData, width: number): CardPlace[] {
  const across = cardsAcross(width);
  const height = tableCardHeight(table);
  const shown = shownRows(table);
  const places: CardPlace[] = [];
  let top = TABLE_TITLE_HEIGHT + TABLE_CARD_GAP;
  for (const group of shown.groups) {
    if (shown.grouped) top += TABLE_GROUP_HEIGHT;
    group.rows.forEach((row, index) => {
      const line = Math.floor(index / across);
      const column = index % across;
      places.push({
        row,
        x: TABLE_CARD_GAP + column * (TABLE_CARD_WIDTH + TABLE_CARD_GAP),
        y: top + line * (height + TABLE_CARD_GAP),
        w: TABLE_CARD_WIDTH,
        h: height,
      });
    });
    top += Math.max(1, Math.ceil(group.rows.length / across)) * (height + TABLE_CARD_GAP);
  }
  return places;
}

/**
 * Where the cards layout draws the card of each row a table shows, in the view's order, for a
 * table `width` wide; none for a table shown as a grid or with no columns. The same list is
 * answered again while the table's data and width are the same.
 */
export function cardPlaces(table: TableData, width: number): readonly CardPlace[] {
  if (tableLayout(table) !== "cards" || table.columns.length === 0) return [];
  const kept = CARD_PLACES.get(table);
  if (kept !== undefined && kept.width === width) return kept.places;
  const places = Object.freeze(layCards(table, width));
  CARD_PLACES.set(table, { width, places });
  return places;
}

/**
 * Where a row's card shows its cover: the top of its card, across its width.
 */
export function coverBox(place: TableBox): TableBox {
  return { x: place.x, y: place.y, w: place.w, h: Math.min(TABLE_COVER_HEIGHT, place.h) };
}

/**
 * Whether a point lies in a box.
 */
function inside(box: TableBox, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
}

/**
 * Each row's line in the grid, across the grid's columns and no wider than the table.
 */
function gridBoxes(table: TableData, width: number): { row: TableRow; box: TableBox }[] {
  const w = Math.max(0, Math.min(gridWidth(table), width - TABLE_BORDER_WIDTH * 2));
  return gridPlaces(table).rows.map((place) => ({
    row: place.row,
    box: { x: TABLE_BORDER_WIDTH, y: place.top + TABLE_BORDER_WIDTH, w, h: TABLE_ROW_HEIGHT },
  }));
}

/**
 * The row whose line (in the grid) or card (in the cards layout) lies under a point `x` and `y`
 * board units from the top left corner of a table `width` wide, or null for none: its title bar,
 * its row of names, a heading, a gap between cards, or a row its filters hide.
 */
export function rowAt(table: TableData, width: number, x: number, y: number): TableRow | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (tableLayout(table) === "cards") {
    return cardPlaces(table, width).find((place) => inside(place, x, y))?.row ?? null;
  }
  return gridBoxes(table, width).find((place) => inside(place.box, x, y))?.row ?? null;
}

/**
 * Where a row is outlined while files are dragged over it, from the table's top left corner: its
 * card, or its line in the grid; null for a row the table does not show.
 */
export function rowBox(table: TableData, width: number, row: string): TableBox | null {
  if (tableLayout(table) === "cards") {
    const place = cardPlaces(table, width).find((each) => each.row.id === row);
    return place === undefined ? null : { x: place.x, y: place.y, w: place.w, h: place.h };
  }
  return gridBoxes(table, width).find((place) => place.row.id === row)?.box ?? null;
}
