/**
 * @module
 * A table pointing at its dataset (#1670): its card draws the skeleton of its rows in the box
 * under its title bar until the first window arrives, then those rows with its board view's
 * columns. Hostile: a box that is no size, a cell that is script-shaped text, empty cells, and no
 * board to read from.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import type { WindowedRows } from "@notorious/app/plugin";
import { TableView } from "../src/tableCard.tsx";
import { PointedCellLayer, skeletonRows, windowTable } from "../src/pointedTable.tsx";

const COLUMNS = [
  { id: "c0", name: "Name", type: "text" as const, order: "a0" },
  { id: "c1", name: "Cost", type: "number" as const, order: "a1" },
];

/**
 * A pointed table 320 by 240.
 */
function pointed(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t1",
    kind: "table",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    title: "Trip",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    content: { asset: "01JB8Q00000000000000000DOC" },
    table: { columns: COLUMNS, rows: [] },
    ...fields,
  };
}

/**
 * Rows a window delivered.
 */
function rowsOf(values: readonly (readonly (string | number | null)[])[]): WindowedRows {
  return {
    state: {
      status: "ready",
      window: {
        sequence: 1,
        start: 0,
        total: values.length,
        fields: ["c0", "c1"],
        rows: values.map((row, at) => ({ id: `r${at}`, values: row })),
      },
    },
    first: 0,
    total: values.length,
    visible: 60,
    show: () => {},
    scrollTo: () => {},
    reshape: () => {},
    onChange: () => () => {},
    close: () => {},
  };
}

Deno.test("pointed table: with no rows yet it draws their skeleton under its title", () => {
  const html = renderToStaticMarkup(<TableView block={pointed()} />);
  assertStringIncludes(html, `data-skeleton="rows"`);
  assertStringIncludes(html, "Trip");
});

Deno.test("pointed table: a window's rows become the table's rows in its order", () => {
  const table = windowTable(COLUMNS, rowsOf([["Flights", 420], ["Hotel", null]]));
  assertEquals(table.rows.map((row) => row.cells), [{ c0: "Flights", c1: "420" }, { c0: "Hotel" }]);
  assert((table.rows[0]?.order ?? "") < (table.rows[1]?.order ?? ""));
  assertEquals(table.columns, COLUMNS);
});

Deno.test("pointed table: rows not ready are none, and script-shaped text stays text", () => {
  const waiting: WindowedRows = {
    state: { status: "waiting" },
    first: 0,
    total: 0,
    visible: 60,
    show: () => {},
    scrollTo: () => {},
    reshape: () => {},
    onChange: () => () => {},
    close: () => {},
  };
  assertEquals(windowTable(COLUMNS, waiting).rows, []);
  const script = windowTable(COLUMNS, rowsOf([["<script>alert(1)</script>", 1]]));
  assertEquals(script.rows[0]?.cells["c0"], "<script>alert(1)</script>");
});

Deno.test("pointed table: the skeleton draws as many rows as fit, at least one and at most 50", () => {
  assertEquals(skeletonRows(208), 6);
  assertEquals(skeletonRows(0), 1);
  assertEquals(skeletonRows(Number.NaN), 1);
  assertEquals(skeletonRows(1e9), 50);
  const html = renderToStaticMarkup(<TableView block={pointed({ w: Number.NaN, h: -5 })} />);
  assertStringIncludes(html, `data-skeleton="rows"`);
});

Deno.test("pointed table: the window's columns are the grid's, in the dataset's order", () => {
  const window = {
    sequence: 1,
    start: 0,
    total: 1,
    fields: ["tag", "c0"],
    rows: [{ id: "r0", values: ["a", "Flights"] }],
    columns: [
      {
        id: "tag",
        name: "Tag",
        type: "choice",
        width: 150,
        choices: [{ id: "a", name: "Open", color: "green" }, {
          id: "b",
          name: "Odd",
          color: "plaid",
        }],
      },
      { id: "c0", name: "Name", type: "plaid", width: null },
    ],
  };
  const rows: WindowedRows = {
    state: { status: "ready", window },
    first: 0,
    total: 1,
    visible: 60,
    show: () => {},
    scrollTo: () => {},
    reshape: () => {},
    onChange: () => () => {},
    close: () => {},
  };
  const table = windowTable([], rows);
  assertEquals(table.columns.map((column) => [column.id, column.name, column.type]), [
    ["tag", "Tag", "choice"],
    ["c0", "Name", "text"],
  ]);
  assert((table.columns[0]?.order ?? "") < (table.columns[1]?.order ?? ""));
  assertEquals(table.columns[0]?.width, 150);
  assertEquals(table.columns[1]?.width, undefined);
  assertEquals(table.columns[0]?.choices, [{ id: "a", name: "Open", color: "green" }, {
    id: "b",
    name: "Odd",
  }]);
  assertEquals(table.rows[0]?.cells, { tag: "a", c0: "Flights" });
  // A window with no columns draws the ones the block holds.
  assertEquals(windowTable(COLUMNS, rowsOf([["x", 1]])).columns, COLUMNS);
});

Deno.test("pointed table: a table that holds no columns of its own draws its rows' skeleton, never the empty note", () => {
  const html = renderToStaticMarkup(<TableView block={pointed({ table: undefined })} />);
  assertStringIncludes(html, `data-skeleton="rows"`);
  assert(!html.includes("no columns yet"));
  // An inline table with no columns still says so.
  const inline = renderToStaticMarkup(
    <TableView block={pointed({ table: undefined, content: undefined })} />,
  );
  assertStringIncludes(inline, "no columns yet");
});

Deno.test("pointed table: one window state is one table, so a keystroke never makes it again", () => {
  const rows = rowsOf([["Flights", 420]]);
  assert(windowTable(COLUMNS, rows) === windowTable(COLUMNS, rows));
  // Other columns held make another table, and another state makes another.
  assert(windowTable([], rows) !== windowTable(COLUMNS, rows));
  assert(windowTable(COLUMNS, rowsOf([["Flights", 420]])) !== windowTable(COLUMNS, rows));
});

Deno.test("pointed table: its cell layer draws nothing outside a board, and nothing before the rows arrive", () => {
  assertEquals(renderToStaticMarkup(<PointedCellLayer block={pointed()} />), "");
});

Deno.test("pointed table: a patch that changes a cell gives the grid the columns it drew, so no row is drawn again for it", () => {
  const columns = [{ id: "c0", name: "Name", type: "text", width: null }];
  // The window as a patch leaves it: the same list of columns with a cell changed.
  const stateOf = (value: string, listed: typeof columns): WindowedRows => ({
    state: {
      status: "ready",
      window: {
        sequence: 1,
        start: 0,
        total: 2,
        fields: ["c0"],
        rows: [{ id: "r0", values: [value] }, { id: "r1", values: ["same"] }],
        columns: listed,
      },
    },
    first: 0,
    total: 2,
    visible: 60,
    show: () => {},
    scrollTo: () => {},
    reshape: () => {},
    onChange: () => () => {},
    close: () => {},
  });
  const before = windowTable([], stateOf("a", columns));
  const after = windowTable([], stateOf("ab", columns));
  // A new state, a new table, the same columns: the grid's rows compare their columns by identity.
  assert(before !== after);
  assert(before.columns === after.columns);
  assertEquals(after.rows[0]?.cells["c0"], "ab");
  // Another list of columns (a column renamed) is other columns.
  const renamed = windowTable(
    [],
    stateOf("a", [{ id: "c0", name: "Title", type: "text", width: null }]),
  );
  assert(renamed.columns !== before.columns);
  assertEquals(renamed.columns[0]?.name, "Title");
});
