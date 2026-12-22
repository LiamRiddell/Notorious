/**
 * @module
 * Tests of a table's grid places and keyboard steps (#1409, ADR-0331): where each row and column
 * sits as the card draws it, which cell a point is on, and where the arrows, Tab, Home and End go.
 * Hostile input throughout: points off the grid and not finite, prototype names as ids, cells of a
 * row filtered out or gone, a table shown as cards, and a table at its limit of 1,000 rows and 50
 * columns.
 */
import { assert, assertEquals } from "@std/assert";
import {
  cellAt,
  cellBox,
  columnAt,
  copyTable,
  firstCell,
  gridPlaces,
  liveView,
  sameCell,
  shownRows,
  showsCell,
  steppedCell,
  TABLE_BORDER_WIDTH,
  TABLE_GROUP_HEIGHT,
  TABLE_HEADER_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_TITLE_HEIGHT,
} from "../blocks.ts";
import {
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  type TableColumn,
  type TableData,
} from "@notorious/protocol";
import { assertFasterThan } from "#test-kit";

const NAME: TableColumn = { id: "name", name: "Name", type: "text", order: "V1", width: 200 };
const STATUS: TableColumn = {
  id: "status",
  name: "Status",
  type: "choice",
  order: "V2",
  choices: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }],
};
const PROTO: TableColumn = { id: "c3", name: "__proto__", type: "text", order: "V3" };

/**
 * Three rows of two columns, and a third column named after the prototype.
 */
function sample(): TableData {
  return {
    columns: [NAME, STATUS, PROTO],
    rows: [
      { id: "r1", order: "V1", cells: { name: "Tent", status: "done" } },
      { id: "r2", order: "V2", cells: { name: "Stove", status: "todo" } },
      { id: "r3", order: "V3", cells: { name: "Map" } },
    ],
  };
}

/**
 * Where the first row starts inside the card's border.
 */
const FIRST_TOP = TABLE_TITLE_HEIGHT + TABLE_HEADER_HEIGHT;

Deno.test("table grid: rows sit under the title and the names, columns side by side", () => {
  const places = gridPlaces(sample());
  assertEquals(places.rows.map((place) => [place.row.id, place.top]), [
    ["r1", FIRST_TOP],
    ["r2", FIRST_TOP + TABLE_ROW_HEIGHT],
    ["r3", FIRST_TOP + 2 * TABLE_ROW_HEIGHT],
  ]);
  assertEquals(places.columns.map((place) => [place.column.id, place.left, place.width]), [
    ["name", 0, 200],
    ["status", 200, 160],
    ["c3", 360, 160],
  ]);
});

Deno.test("table grid: grouped rows sit under their group's heading, in the view's order", () => {
  const table: TableData = { ...sample(), view: { group: "status" } };
  const places = gridPlaces(table);
  // To do first (the column's order of choices), then Done, then the empty cell's group.
  assertEquals(places.rows.map((place) => [place.row.id, place.top]), [
    ["r2", FIRST_TOP + TABLE_GROUP_HEIGHT],
    ["r1", FIRST_TOP + 2 * TABLE_GROUP_HEIGHT + TABLE_ROW_HEIGHT],
    ["r3", FIRST_TOP + 3 * TABLE_GROUP_HEIGHT + 2 * TABLE_ROW_HEIGHT],
  ]);
  // A point on a heading is on no cell.
  assertEquals(cellAt(table, 10, FIRST_TOP + 5 + TABLE_BORDER_WIDTH), null);
});

Deno.test("table grid: a point reads the cell under it, and nothing off the cells", () => {
  const table = sample();
  const inRow = (index: number) => TABLE_BORDER_WIDTH + FIRST_TOP + index * TABLE_ROW_HEIGHT + 4;
  assertEquals(cellAt(table, 10, inRow(0)), { row: "r1", column: "name" });
  assertEquals(cellAt(table, 210, inRow(1)), { row: "r2", column: "status" });
  assertEquals(cellAt(table, 400, inRow(2)), { row: "r3", column: "c3" });
  // The title bar, the row of names, the foot, past the last column and outside the border.
  assertEquals(cellAt(table, 10, 10), null);
  assertEquals(cellAt(table, 10, TABLE_TITLE_HEIGHT + 4), null);
  assertEquals(cellAt(table, 10, inRow(3)), null);
  assertEquals(cellAt(table, 600, inRow(0)), null);
  assertEquals(cellAt(table, 0, inRow(0)), null);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
    assertEquals(cellAt(table, bad, inRow(0)), null);
    assertEquals(cellAt(table, 10, bad), null);
  }
});

Deno.test("table grid: a cell's box, and none for a cell the grid does not show", () => {
  const table: TableData = {
    ...sample(),
    view: { filters: [{ column: "status", test: "notEmpty" }] },
  };
  assertEquals(cellBox(table, { row: "r2", column: "status" }), {
    x: 200,
    y: FIRST_TOP + TABLE_ROW_HEIGHT,
    w: 160,
    h: TABLE_ROW_HEIGHT,
  });
  // r3 is filtered out; a gone row, a gone column and prototype names are not cells.
  assertEquals(cellBox(table, { row: "r3", column: "name" }), null);
  assertEquals(showsCell(table, { row: "gone", column: "name" }), false);
  assertEquals(showsCell(table, { row: "r1", column: "gone" }), false);
  assertEquals(showsCell(table, { row: "constructor", column: "toString" }), false);
  assertEquals(showsCell(table, { row: "r1", column: "c3" }), true);
  assertEquals(showsCell(table, { row: "r1", column: "__proto__" }), false);
});

Deno.test("table grid: the keyboard steps as a spreadsheet's, held at the edges", () => {
  const table = sample();
  const at = { row: "r2", column: "status" };
  assertEquals(steppedCell(table, at, "up"), { row: "r1", column: "status" });
  assertEquals(steppedCell(table, at, "down"), { row: "r3", column: "status" });
  assertEquals(steppedCell(table, at, "left"), { row: "r2", column: "name" });
  assertEquals(steppedCell(table, at, "right"), { row: "r2", column: "c3" });
  assertEquals(steppedCell(table, at, "rowStart"), { row: "r2", column: "name" });
  assertEquals(steppedCell(table, at, "rowEnd"), { row: "r2", column: "c3" });
  assertEquals(steppedCell(table, at, "top"), { row: "r1", column: "status" });
  assertEquals(steppedCell(table, at, "bottom"), { row: "r3", column: "status" });
  assertEquals(steppedCell(table, at, "first"), { row: "r1", column: "name" });
  assertEquals(steppedCell(table, at, "last"), { row: "r3", column: "c3" });
  // Held at the edges.
  const corner = { row: "r1", column: "name" };
  assertEquals(steppedCell(table, corner, "up"), corner);
  assertEquals(steppedCell(table, corner, "left"), corner);
  assertEquals(steppedCell(table, corner, "previous"), corner);
  const end = { row: "r3", column: "c3" };
  assertEquals(steppedCell(table, end, "down"), end);
  assertEquals(steppedCell(table, end, "next"), end);
});

Deno.test("table grid: Tab wraps to the next row and Shift+Tab to the previous", () => {
  const table = sample();
  assertEquals(steppedCell(table, { row: "r1", column: "c3" }, "next"), {
    row: "r2",
    column: "name",
  });
  assertEquals(steppedCell(table, { row: "r2", column: "name" }, "previous"), {
    row: "r1",
    column: "c3",
  });
});

Deno.test("table grid: a cell gone or filtered out steps to the first cell, none with no grid", () => {
  const table = sample();
  assertEquals(steppedCell(table, { row: "gone", column: "name" }, "down"), firstCell(table));
  assertEquals(steppedCell(table, { row: "r1", column: "gone" }, "right"), firstCell(table));
  const cards: TableData = { ...table, view: { layout: "cards" } };
  assertEquals(gridPlaces(cards).rows.length, 0);
  assertEquals(cellAt(cards, 10, FIRST_TOP + 5), null);
  assertEquals(steppedCell(cards, { row: "r1", column: "name" }, "down"), null);
  assertEquals(firstCell(cards), null);
  const empty: TableData = { columns: [], rows: [] };
  assertEquals(firstCell(empty), null);
  assertEquals(steppedCell(empty, { row: "r1", column: "name" }, "next"), null);
  const noRows: TableData = { columns: [NAME], rows: [] };
  assertEquals(firstCell(noRows), null);
});

Deno.test("table grid: two cells are the same only when both their row and column are", () => {
  assert(sameCell({ row: "a", column: "b" }, { row: "a", column: "b" }));
  assert(!sameCell({ row: "a", column: "b" }, { row: "a", column: "c" }));
  assert(!sameCell({ row: "a", column: "b" }, null));
  assert(sameCell(null, null));
});

Deno.test("table grid: a table at its limit reads its last cell and steps quickly", () => {
  const columns: TableColumn[] = Array.from({ length: MAX_TABLE_COLUMNS }, (_, index) => ({
    id: `c${index}`,
    name: `Column ${index}`,
    type: "text",
    order: `V${String(index).padStart(3, "0")}`,
  }));
  const rows = Array.from({ length: MAX_TABLE_ROWS }, (_, index) => ({
    id: `r${index}`,
    order: `V${String(index).padStart(4, "0")}`,
    cells: { c0: `Row ${index}` },
  }));
  const table: TableData = { columns, rows };
  const lastTop = TABLE_BORDER_WIDTH + FIRST_TOP + (MAX_TABLE_ROWS - 1) * TABLE_ROW_HEIGHT;
  const lastLeft = TABLE_BORDER_WIDTH + (MAX_TABLE_COLUMNS - 1) * 160;
  assertEquals(cellAt(table, lastLeft + 1, lastTop + 1), { row: "r999", column: "c49" });
  const started = performance.now();
  let cell = firstCell(table);
  for (let step = 0; step < 100 && cell !== null; step++) cell = steppedCell(table, cell, "next");
  // A hundred steps over a thousand rows stay far under one frame each.
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
  assertEquals(cell, { row: "r2", column: "c0" });
});

Deno.test("table grid: a point on the row of names reads its column, nothing elsewhere (#1410)", () => {
  const table = sample();
  const names = TABLE_BORDER_WIDTH + TABLE_TITLE_HEIGHT + 10;
  assertEquals(columnAt(table, TABLE_BORDER_WIDTH + 5, names), "name");
  assertEquals(columnAt(table, TABLE_BORDER_WIDTH + 205, names), "status");
  // The title bar, the rows, past the last column, and points that are not numbers read none.
  assertEquals(columnAt(table, 20, TABLE_BORDER_WIDTH + 10), null);
  assertEquals(columnAt(table, 20, TABLE_BORDER_WIDTH + FIRST_TOP + 5), null);
  assertEquals(columnAt(table, 5_000, names), null);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    assertEquals(columnAt(table, value, names), null);
    assertEquals(columnAt(table, 20, value), null);
  }
  // A table shown as cards, or with no columns, has no row of names.
  assertEquals(columnAt({ ...table, view: { layout: "cards" } }, 20, names), null);
  assertEquals(columnAt({ ...table, columns: [] }, 20, names), null);
});

Deno.test("table view: a part naming a removed column is left out of a copy and the live view", () => {
  const table: TableData = {
    ...sample(),
    view: {
      sort: { column: "gone", direction: "ascending" },
      group: "gone",
      filters: [
        { column: "gone", test: "empty" },
        { column: "name", test: "contains", value: "t" },
      ],
      layout: "cards",
    },
  };
  assertEquals(liveView(table), {
    layout: "cards",
    filters: [{ column: "name", test: "contains", value: "t" }],
  });
  assertEquals(copyTable(table).view, liveView(table));
  // A view naming only columns the table has is the same view; none stays none.
  const kept: TableData = {
    ...sample(),
    view: { sort: { column: "status", direction: "descending" } },
  };
  assertEquals(liveView(kept) === kept.view, true);
  assertEquals(liveView(sample()), undefined);
  // Every filter gone leaves no filters at all; prototype names are just ids no column has.
  const stray: TableData = {
    ...sample(),
    view: { filters: [{ column: "__proto__", test: "empty" }], group: "constructor" },
  };
  assertEquals(liveView(stray), {});
  // The rows shown are the same with the stray parts or without them.
  const live = liveView(table);
  const cleaned: TableData = { ...sample(), ...(live === undefined ? {} : { view: live }) };
  assertEquals(
    shownRows(table).groups.map((group) => group.rows.map((row) => row.id)),
    shownRows(cleaned).groups.map((group) => group.rows.map((row) => row.id)),
  );
});

Deno.test("table view: the rows shown are worked out once for each table's data", () => {
  const table = sample();
  assert(shownRows(table) === shownRows(table), "the same answer for the same data");
  const changed: TableData = {
    ...table,
    view: { sort: { column: "name", direction: "descending" } },
  };
  assert(shownRows(changed) !== shownRows(table), "new data, worked out afresh");
  assertEquals(shownRows(changed).groups[0]?.rows.map((row) => row.id), ["r1", "r2", "r3"]);
});
