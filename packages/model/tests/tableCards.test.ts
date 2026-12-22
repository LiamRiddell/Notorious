/**
 * @module
 * Where a table's rows sit in either layout (#1411): its cards side by side under their groups,
 * worked out once for its data and width, the row under a point and its box, and each card's
 * cover on top; a point off the rows, or one that is no number, reads none.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { TableData } from "@notorious/protocol";
import {
  cardPlaces,
  coverBox,
  rowAt,
  rowBox,
  TABLE_CARD_GAP,
  TABLE_CARD_WIDTH,
  TABLE_COVER_HEIGHT,
  TABLE_GROUP_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_TITLE_HEIGHT,
  tableCardHeight,
} from "../blocks.ts";

/**
 * The third row's picture, its cover.
 */
const COVER = {
  asset: `${"c".repeat(64)}.png`,
  name: "c.png",
  bytes: 1,
  width: 4,
  height: 3,
  cover: true as const,
};

/**
 * A table of an item and a status, five rows, shown as `layout`, the third row with a cover.
 */
function table(layout: "grid" | "cards", group = false): TableData {
  return {
    columns: [
      { id: "item", name: "Item", type: "text", order: "V1" },
      { id: "status", name: "Status", type: "text", order: "V2" },
    ],
    rows: ["a", "b", "c", "d", "e"].map((id, at) => ({
      id,
      order: `V${at}`,
      cells: { item: id, status: at % 2 === 0 ? "even" : "odd" },
      ...(id === "c" ? { files: [COVER] } : {}),
    })),
    view: { layout, ...(group ? { group: "status" } : {}) },
  };
}

Deno.test("table cards: side by side as many as fit, a line after another", () => {
  const data = table("cards");
  const width = TABLE_CARD_GAP + 2 * (TABLE_CARD_WIDTH + TABLE_CARD_GAP);
  const places = cardPlaces(data, width);
  const height = tableCardHeight(data);
  assertEquals(places.map((place) => place.row.id), ["a", "b", "c", "d", "e"]);
  assertEquals(places.map((place) => [place.x, place.y]), [
    [TABLE_CARD_GAP, TABLE_TITLE_HEIGHT + TABLE_CARD_GAP],
    [TABLE_CARD_GAP * 2 + TABLE_CARD_WIDTH, TABLE_TITLE_HEIGHT + TABLE_CARD_GAP],
    [TABLE_CARD_GAP, TABLE_TITLE_HEIGHT + TABLE_CARD_GAP * 2 + height],
    [TABLE_CARD_GAP * 2 + TABLE_CARD_WIDTH, TABLE_TITLE_HEIGHT + TABLE_CARD_GAP * 2 + height],
    [TABLE_CARD_GAP, TABLE_TITLE_HEIGHT + TABLE_CARD_GAP * 3 + height * 2],
  ]);
  // Worked out once for the same data and width.
  assertStrictEquals(cardPlaces(data, width), places);
  assert(cardPlaces(data, width + 1) !== places);
  // A grid has no cards.
  assertEquals(cardPlaces(table("grid"), width), []);
});

Deno.test("table cards: each group under its heading, a gap after its last line", () => {
  const data = table("cards", true);
  const places = cardPlaces(data, 1000);
  const height = tableCardHeight(data);
  const even = places.filter((place) => place.row.cells["status"] === "even");
  const odd = places.filter((place) => place.row.cells["status"] === "odd");
  const top = TABLE_TITLE_HEIGHT + TABLE_CARD_GAP + TABLE_GROUP_HEIGHT;
  assert(even.every((place) => place.y === top));
  assert(odd.every((place) => place.y === top + height + TABLE_CARD_GAP + TABLE_GROUP_HEIGHT));
});

Deno.test("table rows: the row under a point and its box, in either layout", () => {
  const cards = table("cards");
  const [first, , third] = cardPlaces(cards, 500);
  assertEquals(rowAt(cards, 500, (first?.x ?? 0) + 5, (first?.y ?? 0) + 5)?.id, "a");
  assertEquals(rowAt(cards, 500, (third?.x ?? 0) + 5, (third?.y ?? 0) + 5)?.id, "c");
  // A gap between cards, the title bar and a point that is no number read none.
  assertEquals(rowAt(cards, 500, 2, 60), null);
  assertEquals(rowAt(cards, 500, 30, 10), null);
  assertEquals(rowAt(cards, 500, Number.NaN, 60), null);
  assertEquals(rowBox(cards, 500, "c"), {
    x: third?.x ?? 0,
    y: third?.y ?? 0,
    w: TABLE_CARD_WIDTH,
    h: tableCardHeight(cards),
  });
  const grid = table("grid");
  // The second row's line, under the title bar, the row of names and the first row.
  const second = 1 + 44 + 36 + TABLE_ROW_HEIGHT + 10;
  assertEquals(rowAt(grid, 480, 50, second)?.id, "b");
  assertEquals(rowBox(grid, 480, "b"), { x: 1, y: 1 + 44 + 36 + TABLE_ROW_HEIGHT, w: 320, h: 36 });
  // Past the last column, or on the row of names, is no row.
  assertEquals(rowAt(grid, 480, 400, second), null);
  assertEquals(rowAt(grid, 480, 50, 60), null);
  assertEquals(rowBox(grid, 480, "gone"), null);
  assertEquals(rowBox(grid, 480, "__proto__"), null);
});

Deno.test("table covers: a cover fills the top of its card", () => {
  assertEquals(coverBox({ x: 10, y: 20, w: 220, h: 300 }), {
    x: 10,
    y: 20,
    w: 220,
    h: TABLE_COVER_HEIGHT,
  });
  assertEquals(coverBox({ x: 0, y: 0, w: 220, h: 40 }).h, 40);
});
