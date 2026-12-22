/**
 * @module
 * A table's rows held from their cards (#1428): the row and field under a press, where a field's
 * line is, whether a card is shown, how the keyboard moves between cards and through an open
 * row's fields. A point off every card, a row or column that is gone, a name that is a prototype
 * name and a table with nothing to hold all read none, never a crash.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { TableData } from "@notorious/protocol";
import {
  cardCellAt,
  cardFieldBox,
  cardFields,
  cardHeldBoxes,
  cardPlaces,
  cardShowsColumn,
  type CellStep,
  steppedCard,
  steppedField,
  TABLE_CARD_FIELD_HEIGHT,
  TABLE_CARD_FIELDS,
  TABLE_CARD_GAP,
  TABLE_CARD_WIDTH,
  TABLE_COVER_HEIGHT,
  tableCardHeight,
  tableCovered,
  tableShowsCell,
} from "../blocks.ts";

/**
 * The width of a table card that fits two cards across.
 */
const TWO_ACROSS = TABLE_CARD_GAP + 2 * (TABLE_CARD_WIDTH + TABLE_CARD_GAP);

/**
 * The picture marked as a row's cover.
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
 * A table of `columns` text columns and five rows a to e, shown as `layout`, row c with a cover
 * when `covered`.
 */
function table(
  layout: "grid" | "cards",
  options: { columns?: number; covered?: boolean; filter?: boolean } = {},
): TableData {
  const count = options.columns ?? 2;
  const columns = Array.from({ length: count }, (_, at) => ({
    id: `c${at}`,
    name: `Column ${at}`,
    type: "text" as const,
    order: `V${at}`,
  }));
  return {
    columns,
    rows: ["a", "b", "c", "d", "e"].map((id, at) => ({
      id,
      order: `V${at}`,
      cells: Object.fromEntries(columns.map((column) => [column.id, `${id}${column.id}`])),
      ...(id === "c" && options.covered === true ? { files: [COVER] } : {}),
    })),
    view: {
      layout,
      ...(options.filter === true
        ? { filters: [{ column: "c0", test: "is" as const, value: "bc0" }] }
        : {}),
    },
  };
}

Deno.test("table card cells: the fields are the first columns, at most the card shows", () => {
  assertEquals(cardFields(table("cards")).map((column) => column.id), ["c0", "c1"]);
  const wide = table("cards", { columns: 7 });
  assertEquals(cardFields(wide).length, TABLE_CARD_FIELDS);
  assert(cardShowsColumn(wide, "c3"));
  assert(!cardShowsColumn(wide, "c4"));
  assert(!cardShowsColumn(wide, "nothing"));
});

Deno.test("table card cells: a press holds the row and the field pressed", () => {
  const data = table("cards");
  const [first, second] = cardPlaces(data, TWO_ACROSS);
  assert(first !== undefined && second !== undefined);
  assertEquals(cardCellAt(data, TWO_ACROSS, first.x + 5, first.y + 4), { row: "a", column: "c0" });
  assertEquals(
    cardCellAt(data, TWO_ACROSS, first.x + 5, first.y + TABLE_CARD_FIELD_HEIGHT + 4),
    { row: "a", column: "c1" },
  );
  assertEquals(cardCellAt(data, TWO_ACROSS, second.x + 1, second.y + 1), {
    row: "b",
    column: "c0",
  });
});

Deno.test("table card cells: a press on a cover or below the fields holds the first field", () => {
  const data = table("cards", { covered: true });
  const place = cardPlaces(data, TWO_ACROSS).find((each) => each.row.id === "a");
  assert(place !== undefined);
  assertEquals(cardCellAt(data, TWO_ACROSS, place.x + 3, place.y + 3), { row: "a", column: "c0" });
  assertEquals(
    cardCellAt(data, TWO_ACROSS, place.x + 3, place.y + TABLE_COVER_HEIGHT + 3),
    { row: "a", column: "c0" },
  );
  assertEquals(
    cardCellAt(data, TWO_ACROSS, place.x + 3, place.y + TABLE_COVER_HEIGHT + 30),
    { row: "a", column: "c1" },
  );
  assertEquals(cardCellAt(data, TWO_ACROSS, place.x + 3, place.y + place.h - 1), {
    row: "a",
    column: "c0",
  });
});

Deno.test("table card cells: a gap, the title bar, a grid or a point that is no number hold none", () => {
  const data = table("cards");
  const [first] = cardPlaces(data, TWO_ACROSS);
  assert(first !== undefined);
  assertStrictEquals(cardCellAt(data, TWO_ACROSS, first.x - 1, first.y + 3), null);
  assertStrictEquals(cardCellAt(data, TWO_ACROSS, first.x + 3, 2), null);
  assertStrictEquals(cardCellAt(data, TWO_ACROSS, Number.NaN, first.y), null);
  assertStrictEquals(cardCellAt(data, TWO_ACROSS, first.x, Number.POSITIVE_INFINITY), null);
  assertStrictEquals(cardCellAt(table("grid"), TWO_ACROSS, first.x + 3, first.y + 3), null);
  assertStrictEquals(cardCellAt({ ...data, columns: [] }, TWO_ACROSS, first.x, first.y), null);
});

Deno.test("table card cells: a field's line is on the card, one past the card's is under it", () => {
  const data = table("cards", { columns: 6 });
  const place = cardPlaces(data, TWO_ACROSS)[0];
  assert(place !== undefined);
  const third = cardFieldBox(data, TWO_ACROSS, { row: "a", column: "c2" });
  assertEquals(third, {
    x: place.x,
    y: place.y + 2 * TABLE_CARD_FIELD_HEIGHT,
    w: TABLE_CARD_WIDTH,
    h: TABLE_CARD_FIELD_HEIGHT,
  });
  const past = cardFieldBox(data, TWO_ACROSS, { row: "a", column: "c5" });
  assertEquals(past, {
    x: place.x,
    y: place.y + tableCardHeight(data),
    w: TABLE_CARD_WIDTH,
    h: TABLE_CARD_FIELD_HEIGHT,
  });
  assertEquals(tableCovered(data), false);
});

Deno.test("table card cells: a cover moves every field's line down", () => {
  const plain = table("cards");
  const covered = table("cards", { covered: true });
  const before = cardFieldBox(plain, TWO_ACROSS, { row: "a", column: "c0" });
  const after = cardFieldBox(covered, TWO_ACROSS, { row: "a", column: "c0" });
  assert(before !== null && after !== null);
  assert(tableCovered(covered));
  assertEquals(after.y - before.y, TABLE_COVER_HEIGHT);
});

Deno.test("table card cells: a card or column that is gone has no box", () => {
  const data = table("cards");
  assertStrictEquals(cardFieldBox(data, TWO_ACROSS, { row: "zz", column: "c0" }), null);
  assertStrictEquals(cardFieldBox(data, TWO_ACROSS, { row: "a", column: "zz" }), null);
  assertStrictEquals(cardFieldBox(data, TWO_ACROSS, { row: "a", column: "__proto__" }), null);
  assertStrictEquals(cardHeldBoxes(data, TWO_ACROSS, { row: "zz", column: "c0" }), null);
  assertStrictEquals(cardFieldBox(table("grid"), TWO_ACROSS, { row: "a", column: "c0" }), null);
});

Deno.test("table card cells: the held boxes are the card and the field's line on it", () => {
  const data = table("cards");
  const boxes = cardHeldBoxes(data, TWO_ACROSS, { row: "b", column: "c1" });
  const place = cardPlaces(data, TWO_ACROSS)[1];
  assert(boxes !== null && place !== undefined);
  assertEquals(boxes.card, { x: place.x, y: place.y, w: place.w, h: place.h });
  assertEquals(boxes.field.y, place.y + TABLE_CARD_FIELD_HEIGHT);
});

Deno.test("table card cells: a table shows a cell in the layout it is in", () => {
  const grid = table("grid", { filter: true });
  const cards = table("cards", { filter: true, columns: 6 });
  assert(tableShowsCell(grid, { row: "b", column: "c0" }));
  assert(!tableShowsCell(grid, { row: "a", column: "c0" }));
  assert(tableShowsCell(cards, { row: "b", column: "c5" }));
  assert(!tableShowsCell(cards, { row: "a", column: "c0" }));
  assert(!tableShowsCell(cards, { row: "b", column: "gone" }));
  assert(!tableShowsCell(cards, { row: "b", column: "constructor" }));
});

/**
 * The row the keyboard lands on from `row` by `step`, with the field `column` held.
 */
function stepFrom(
  data: TableData,
  row: string,
  step: CellStep,
  column = "c1",
): string | undefined {
  const to = steppedCard(data, TWO_ACROSS, { row, column }, step);
  return to === null ? undefined : `${to.row}:${to.column}`;
}

Deno.test("table card cells: arrows move between cards in lines and keep the field", () => {
  const data = table("cards");
  // Two across: a b / c d / e.
  assertEquals(stepFrom(data, "a", "right"), "b:c1");
  assertEquals(stepFrom(data, "b", "left"), "a:c1");
  assertEquals(stepFrom(data, "a", "down"), "c:c1");
  assertEquals(stepFrom(data, "d", "up"), "b:c1");
  assertEquals(stepFrom(data, "d", "down"), "e:c1");
  assertEquals(stepFrom(data, "e", "up"), "c:c1");
});

Deno.test("table card cells: the arrows are held at the edges", () => {
  const data = table("cards");
  assertEquals(stepFrom(data, "a", "left"), "a:c1");
  assertEquals(stepFrom(data, "a", "up"), "a:c1");
  assertEquals(stepFrom(data, "e", "down"), "e:c1");
  assertEquals(stepFrom(data, "e", "right"), "e:c1");
  assertEquals(stepFrom(data, "e", "next"), "e:c1");
  assertEquals(stepFrom(data, "a", "previous"), "a:c1");
});

Deno.test("table card cells: Tab goes card to card across the lines", () => {
  const data = table("cards");
  assertEquals(stepFrom(data, "b", "next"), "c:c1");
  assertEquals(stepFrom(data, "c", "previous"), "b:c1");
});

Deno.test("table card cells: Home, End and Ctrl go to a line's or the table's ends", () => {
  const data = table("cards");
  assertEquals(stepFrom(data, "d", "rowStart"), "c:c1");
  assertEquals(stepFrom(data, "c", "rowEnd"), "d:c1");
  assertEquals(stepFrom(data, "e", "rowEnd"), "e:c1");
  assertEquals(stepFrom(data, "d", "top"), "b:c1");
  assertEquals(stepFrom(data, "b", "bottom"), "e:c1");
  assertEquals(stepFrom(data, "d", "first"), "a:c1");
  assertEquals(stepFrom(data, "a", "last"), "e:c1");
});

Deno.test("table card cells: a card or field no longer there moves to the first", () => {
  const data = table("cards");
  assertEquals(stepFrom(data, "zz", "right"), "a:c1");
  assertEquals(stepFrom(data, "b", "right", "gone"), "c:c0");
  assertEquals(stepFrom(data, "constructor", "down", "__proto__"), "a:c0");
});

Deno.test("table card cells: a table with no card to step to gives none", () => {
  assertStrictEquals(
    steppedCard(table("grid"), TWO_ACROSS, { row: "a", column: "c0" }, "right"),
    null,
  );
  assertStrictEquals(
    steppedCard({ ...table("cards"), rows: [] }, TWO_ACROSS, { row: "a", column: "c0" }, "down"),
    null,
  );
});

Deno.test("table card cells: the cards follow the view's order and its groups", () => {
  const base = table("cards");
  const grouped: TableData = {
    ...base,
    rows: base.rows.map((row, at) => ({
      ...row,
      cells: { ...row.cells, c1: at % 2 === 0 ? "even" : "odd" },
    })),
    view: { layout: "cards", group: "c1" },
  };
  // The even group (a, c, e) comes before the odd one (b, d), each under its heading.
  const order = cardPlaces(grouped, TWO_ACROSS).map((place) => place.row.id);
  assertEquals(order, ["a", "c", "e", "b", "d"]);
  assertEquals(stepFrom(grouped, "e", "next"), "b:c1");
  assertEquals(stepFrom(grouped, "a", "down"), "e:c1");
  assertEquals(stepFrom(grouped, "e", "down"), "b:c1");
});

Deno.test("table card cells: an open row steps through every one of its columns", () => {
  const data = table("cards", { columns: 6 });
  assertEquals(steppedField(data, { row: "a", column: "c0" }, "down"), { row: "a", column: "c1" });
  assertEquals(steppedField(data, { row: "a", column: "c3" }, "next"), { row: "a", column: "c4" });
  assertEquals(steppedField(data, { row: "a", column: "c4" }, "next"), { row: "a", column: "c5" });
  assertEquals(steppedField(data, { row: "a", column: "c5" }, "up"), { row: "a", column: "c4" });
  assertEquals(steppedField(data, { row: "a", column: "c1" }, "previous"), {
    row: "a",
    column: "c0",
  });
});

Deno.test("table card cells: an open row stops at its first and last fields", () => {
  const data = table("cards", { columns: 3 });
  assertStrictEquals(steppedField(data, { row: "a", column: "c2" }, "down"), null);
  assertStrictEquals(steppedField(data, { row: "a", column: "c0" }, "up"), null);
  assertStrictEquals(steppedField(data, { row: "a", column: "gone" }, "down"), null);
  assertStrictEquals(steppedField(data, { row: "a", column: "__proto__" }, "next"), null);
});

Deno.test("table card cells: steps that name no field read none", () => {
  const data = table("cards");
  const steps: CellStep[] = [
    "left",
    "right",
    "rowStart",
    "rowEnd",
    "top",
    "bottom",
    "first",
    "last",
  ];
  for (const step of steps) {
    assertStrictEquals(steppedField(data, { row: "a", column: "c0" }, step), null);
  }
});
