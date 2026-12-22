/**
 * @module
 * How the canvas draws a table (#1250, ADR-0331). Far out it is the same colored tile as any
 * card, in its fill. At the middle level of detail it is a card with its title bar, its row of
 * column names shaded, and a line between each column and each row it shows (or an outline for
 * each row's card in the cards layout), so its shape reads before its words do; its title is drawn
 * as plain text. Close up the card layer draws the table itself with its cells. The lines drawn
 * are capped, so a table of a thousand rows costs no more to draw than one of a hundred and the
 * 10,000-block budget holds.
 *
 * In the cards layout a row's cover (#1411) is drawn on its card at every level of detail: close
 * up the card layer shows the picture itself; at the middle level the decoded copy fills the top
 * of the card, cut to its place, over a band in the picture's own color while it loads; far out
 * the band alone, in the picture's average color, on the table's tile. The covers drawn are the
 * cards drawn, so they are capped the same way.
 *
 * A collapsed table (#1507, ADR-0189) is its header row: its tile, in its fill, and its title,
 * which is its own or else the first cell with text in it (`foldedTableTitle`); no grid, no row
 * cards and no covers are drawn, though its data is all still there. A press on the chevron the
 * card layer draws on a folded table's header is answered by the scene (`collapseToggle`).
 */
import {
  type CardPlace,
  cardPlaces,
  columnWidth,
  coverBox,
  foldedTableTitle,
  rowCover,
  shownRows,
  TABLE_GROUP_HEIGHT,
  TABLE_HEADER_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_TITLE_HEIGHT,
  tableLayout,
  tableOf,
} from "@notorious/model/blocks";
import {
  type BlockDrawing,
  CARD_PADDING,
  cardMapLook,
  drawCardShape,
  type MapLook,
  type OwnLook,
  type PicturePlace,
  plainName,
  type SceneBlock,
  type ScenePicture,
  type SceneTheme,
  shapeLook,
  type ShapePen,
  type TextLook,
  textStyle,
} from "@notorious/canvas/plugin";
import { TABLE } from "./tableDefinition.ts";
import { translate } from "./tablesWords.ts";

/**
 * The most row lines, and the most row cards, a table draws at the middle level of detail: past
 * them its shape is already plain, and each more line would cost every frame it is drawn in.
 */
export const MAX_DRAWN_ROWS = 120;

/**
 * The radius of a table's card corners, in board units: the kit's `card-radius-board`, which is
 * `radius-xl` (14) as every other card on the board has it (visual pass V13 and V16, #1872).
 */
export const TABLE_RADIUS = 14;

/**
 * The table's own look in a theme: the kit's card with a hairline, its title in the sans.
 */
function ownLook(theme: SceneTheme): OwnLook {
  return {
    fill: theme.card,
    border: theme.border,
    borderWidth: 1,
    radius: TABLE_RADIUS,
    foreground: theme.cardForeground,
    font: "sans",
    textSize: 14,
  };
}

/**
 * Draws the grid: the shaded row of names, a line under the title, a line between each column
 * and under each row shown (and a band for each group's heading), all inside the card.
 */
function drawGrid(card: ShapePen, block: SceneBlock, height: number, theme: SceneTheme): void {
  const table = tableOf(block);
  const line = { color: theme.border, alpha: 1, width: 1 };
  // The row of names under the title bar, then a line between each two columns.
  const header = TABLE_TITLE_HEIGHT;
  card.rect(0, header, block.w, Math.min(TABLE_HEADER_HEIGHT, height - header))
    .fill({ color: theme.muted, alpha: 0.08 });
  card.moveTo(0, header).lineTo(block.w, header).stroke(line);
  const top = header + TABLE_HEADER_HEIGHT;
  let x = 0;
  for (const column of table.columns.slice(0, -1)) {
    x += columnWidth(column);
    if (x >= block.w) break;
    card.moveTo(x, header).lineTo(x, height).stroke(line);
  }
  // Then a band for each group's heading and a line above each row, as far as the card reaches.
  let y = top;
  let drawn = 0;
  const shown = shownRows(table);
  for (const group of shown.groups) {
    if (shown.grouped) {
      card.rect(0, y, block.w, TABLE_GROUP_HEIGHT).fill({ color: theme.muted, alpha: 0.05 });
      y += TABLE_GROUP_HEIGHT;
    }
    for (const _row of group.rows) {
      if (y >= height || drawn >= MAX_DRAWN_ROWS) return;
      card.moveTo(0, y).lineTo(block.w, y).stroke(line);
      y += TABLE_ROW_HEIGHT;
      drawn++;
    }
  }
}

/**
 * The cards a table draws `height` tall: the first MAX_DRAWN_ROWS of its cards layout's cards
 * that fit on it whole, in the view's order.
 */
export function drawnCards(block: SceneBlock, height: number): readonly CardPlace[] {
  const drawn: CardPlace[] = [];
  for (const place of cardPlaces(tableOf(block), block.w)) {
    if (drawn.length >= MAX_DRAWN_ROWS || place.y + place.h > height) break;
    drawn.push(place);
  }
  return drawn;
}

/**
 * The look of a row's cover the page knows, or undefined for a row with no cover or none known.
 */
function coverLook(block: SceneBlock, place: CardPlace): ScenePicture | undefined {
  const cover = rowCover(place.row);
  return cover === undefined ? undefined : block.covers?.get(cover.asset);
}

/**
 * Fills the top of each drawn card whose row has a cover with a band: the picture's average color
 * once the page knows it, the theme's muted ink faintly until then. Far out it is all the cover
 * shows; at the middle level the picture is drawn over it.
 */
function drawCoverBands(
  card: ShapePen,
  block: SceneBlock,
  cards: readonly CardPlace[],
  theme: SceneTheme,
): void {
  for (const place of cards) {
    if (rowCover(place.row) === undefined) continue;
    const box = coverBox(place);
    const color = coverLook(block, place)?.color ?? null;
    card.rect(box.x, box.y, box.w, box.h).fill(
      color === null ? { color: theme.muted, alpha: 0.12 } : { color },
    );
  }
}

/**
 * Draws the cards layout: an outline for each row's card, side by side, inside the card, and the
 * band of each cover under its picture.
 */
function drawCards(card: ShapePen, block: SceneBlock, height: number, theme: SceneTheme): void {
  const line = { color: theme.border, alpha: 1, width: 1 };
  card.moveTo(0, TABLE_TITLE_HEIGHT).lineTo(block.w, TABLE_TITLE_HEIGHT).stroke(line);
  const cards = drawnCards(block, height);
  drawCoverBands(card, block, cards, theme);
  for (const place of cards) card.roundRect(place.x, place.y, place.w, place.h, 8).stroke(line);
}

/**
 * The covers' places drawn last, by block, so a table drawn again unchanged reads them again
 * without laying out its cards.
 */
const COVER_PLACES = new WeakMap<
  SceneBlock,
  { readonly height: number; readonly places: readonly PicturePlace[] }
>();

/**
 * Where a table in the cards layout draws each cover the page has decoded, at the top of its
 * row's card, cut to that place; none for a table shown as a grid or with no cover shown.
 */
export function tableCovers(block: SceneBlock, height: number): readonly PicturePlace[] {
  if (block.collapsed || block.covers === undefined || block.covers.size === 0) return [];
  const kept = COVER_PLACES.get(block);
  if (kept !== undefined && kept.height === height) return kept.places;
  const places: PicturePlace[] = [];
  for (const place of drawnCards(block, height)) {
    const look = coverLook(block, place);
    if (look?.state !== "ready" || look.bitmap === null) continue;
    places.push({ ...coverBox(place), alpha: 1, bitmap: look.bitmap });
  }
  COVER_PLACES.set(block, { height, places });
  return places;
}

/**
 * The text a table shows in its title bar: its title, or the word for a table drawn lighter. Collapsed with no
 * title of its own, it is named from its first cell with text in it, as the card layer names it.
 */
export function tableCaption(
  block: Pick<SceneBlock, "title"> & Partial<Pick<SceneBlock, "collapsed" | "table">>,
): {
  readonly text: string;
  readonly titled: boolean;
} {
  const name = block.collapsed ? foldedTableTitle(block.title, tableOf(block)) : block.title;
  const titled = plainName(name.trim());
  return titled === ""
    ? { text: translate("table.name"), titled: false }
    : { text: titled, titled: true };
}

/**
 * The table's drawing.
 */
export const TABLE_DRAWING: BlockDrawing = Object.freeze({
  kind: "table",
  // Its selection line follows its rounded corners (ADR-0418).
  selectionRadius: TABLE_RADIUS,
  grip: null,
  nameLabel: null,
  // A click selects it; a click on the selected table selects the cell under it, and a click on
  // that cell, a double click or Enter edits it where it sits (the app's cells, #1409).
  clickEdits: true,
  // A folded table's chevron is the way back, so the scene answers a press on it only while the
  // table is folded: the open table's title bar draws none (#1507).
  collapseToggle: "folded",
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    const look = shapeLook(TABLE, block.style, theme, ownLook(theme));
    drawCardShape(card, block, height, look, far);
    // A folded table is its tile and its title, whatever its data holds (#1507).
    if (block.collapsed) return;
    const cards = tableLayout(tableOf(block)) === "cards";
    // Far out a table is its tile, with each cover's band in its picture's color on it.
    if (far) {
      if (cards && block.covers !== undefined) {
        drawCoverBands(card, block, drawnCards(block, height), theme);
      }
      return;
    }
    if (cards) drawCards(card, block, height, theme);
    else drawGrid(card, block, height, theme);
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook =>
    cardMapLook(shapeLook(TABLE, block.style, theme, ownLook(theme)), theme),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    const style = textStyle(TABLE, block.style, theme, ownLook(theme));
    const caption = tableCaption(block);
    return {
      title: {
        text: caption.text,
        x: CARD_PADDING,
        y: CARD_PADDING - 2,
        fill: style.color,
        alpha: caption.titled ? style.alpha : style.alpha * 0.6,
        fontFamily: style.titleFontFamily,
        fontSize: 15,
        align: "left",
      },
      body: null,
    };
  },
  originalSize: (block: SceneBlock) => TABLE.originalSize(block),
  pictures: tableCovers,
});
