/**
 * @module
 * What a collapsed table's header says and what folding it keeps (#1507, ADR-0189): the title
 * falls back from the table's own title to its first cell with something to read, cut at 80
 * characters; the summary is the count of every row; someone else's change is news only when it
 * changes what the table holds. A kind that does not fold (a sticky) reads as open whatever an
 * older board or an agent stored. Hostile text
 * (inherited property names, markup, direction overrides, zero-width characters, a table of
 * 100,000 cells) reads as text, safely and quickly.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardError } from "../module.ts";
import {
  FOLDED_CELLS_READ,
  FOLDED_TEXT_LIMIT,
  foldedRowCount,
  foldedTableTitle,
  sameTableContent,
} from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";
import type { TableColumn, TableData } from "@notorious/protocol";

const ZERO_WIDTH = String.fromCodePoint(0x200b);
const RIGHT_TO_LEFT_OVERRIDE = String.fromCodePoint(0x202e);
const FACE = String.fromCodePoint(0x1f600);

const NAME: TableColumn = { id: "name", name: "Name", type: "text", order: "V1" };
const WEIGHT: TableColumn = { id: "kg", name: "Weight", type: "number", order: "V2" };
const STATUS: TableColumn = {
  id: "status",
  name: "Status",
  type: "choice",
  order: "V3",
  choices: [{ id: "done", name: "Done" }],
};

/**
 * A table of `rows`, each row's cells given by column id.
 */
function tableOf(
  rows: readonly Record<string, string>[],
  columns: readonly TableColumn[] = [NAME, WEIGHT, STATUS],
): TableData {
  return {
    columns,
    rows: rows.map((cells, at) => ({ id: `r${at}`, order: `V${at}`, cells })),
  };
}

Deno.test("folded table title: its own title wins, as written", () => {
  const table = tableOf([{ name: "Tent" }]);
  assertEquals(foldedTableTitle("Kit", table), "Kit");
  assertEquals(
    foldedTableTitle("  spaced  ", table),
    "  spaced  ",
    "an own title is not rewritten",
  );
});

Deno.test("folded table title: with no title, the first cell with something to read", () => {
  assertEquals(foldedTableTitle("", tableOf([{ name: "Tent" }, { name: "Stove" }])), "Tent");
  // Along the first row before down to the next, in the table's own order.
  assertEquals(foldedTableTitle("", tableOf([{ kg: "2.4" }, { name: "Stove" }])), "2.4");
  // Empty cells and cells of spaces are skipped.
  assertEquals(foldedTableTitle("", tableOf([{ name: "  ", kg: "" }, { status: "done" }])), "Done");
  // A choice cell reads as the choice's name, and a choice the column dropped as nothing.
  assertEquals(foldedTableTitle("", tableOf([{ status: "gone" }, { name: "Map" }])), "Map");
});

Deno.test("folded table title: a table with no rows, no columns or only empty cells has none", () => {
  assertEquals(foldedTableTitle("", { columns: [NAME], rows: [] }), "");
  assertEquals(foldedTableTitle("", { columns: [], rows: [] }), "");
  assertEquals(foldedTableTitle("", tableOf([{}, { name: "" }, { kg: "  " }])), "");
  // A cell under a column the table does not have is not read.
  assertEquals(foldedTableTitle("", tableOf([{ nowhere: "Lost" }])), "");
});

Deno.test("folded table title: a title of only zero-width and direction marks counts as none", () => {
  const hidden = `${ZERO_WIDTH}${RIGHT_TO_LEFT_OVERRIDE}${ZERO_WIDTH}`;
  assertEquals(foldedTableTitle(hidden, tableOf([{ name: "Tent" }])), "Tent");
  assertEquals(foldedTableTitle(hidden, tableOf([{ name: hidden }])), "");
  // The marks inside a cell's text are left out of the title taken from it.
  const flipped = `${RIGHT_TO_LEFT_OVERRIDE}Tent${ZERO_WIDTH}pole`;
  assertEquals(foldedTableTitle("", tableOf([{ name: flipped }])), "Tentpole");
});

Deno.test("folded table title: a cell's text is cut at 80 characters, never mid character", () => {
  assertEquals(FOLDED_TEXT_LIMIT, 80);
  assertEquals(foldedTableTitle("", tableOf([{ name: "a".repeat(200) }])), "a".repeat(80));
  const faces = foldedTableTitle("", tableOf([{ name: FACE.repeat(100) }]));
  assertEquals(Array.from(faces).length, 80);
  assert(faces.isWellFormed(), "no half of a surrogate pair is left");
  // Lines run together into one.
  assertEquals(foldedTableTitle("", tableOf([{ name: "a\n\n  b\tc" }])), "a b c");
});

Deno.test("folded table title: markup and prototype names are text, never anything more", async () => {
  const markup = '<img src=x onerror="alert(1)"> <script>boom()</script>';
  assertEquals(foldedTableTitle("", tableOf([{ name: markup }])), markup);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(foldedTableTitle("", tableOf([{ name: word }])), word);
      // A prototype word as a column id reads the column's own cell and inherits nothing.
      const odd: TableColumn = { id: word, name: "Odd", type: "text", order: "V1" };
      assertEquals(foldedTableTitle("", tableOf([{ name: "x" }], [odd])), "", word);
    }
  });
});

Deno.test("folded table title: a table of 100,000 cells costs a bounded look", () => {
  const columns: TableColumn[] = Array.from({ length: 50 }, (_, at) => ({
    id: `c${at}`,
    name: `C${at}`,
    type: "text" as const,
    order: `V${String(at).padStart(3, "0")}`,
  }));
  const empty = Array.from({ length: 2_000 }, () => ({}));
  const big = tableOf(empty, columns);
  assertEquals(big.rows.length * big.columns.length, 100_000);
  const started = performance.now();
  assertEquals(foldedTableTitle("", big), "", "all empty");
  // A cell past the cells read is not found: the look is bounded, not complete.
  const late = tableOf(
    [...empty.slice(0, Math.ceil(FOLDED_CELLS_READ / 50) + 1), { c0: "Late" }],
    columns,
  );
  assertEquals(foldedTableTitle("", late), "");
  // A cell inside the cells read is found.
  const early = tableOf([...empty.slice(0, 10), { c3: "Early" }], columns);
  assertEquals(foldedTableTitle("", early), "Early");
  assertFasterThan(performance.now() - started, 250, "a hundred thousand cells fold in a moment");
});

Deno.test("folded row count: every row the table holds, whatever its view shows", () => {
  assertEquals(foldedRowCount({ columns: [], rows: [] }), 0);
  const table = tableOf([{ name: "a" }, { name: "" }, { name: "c" }]);
  assertEquals(foldedRowCount(table), 3);
  const filtered: TableData = {
    ...table,
    view: { filters: [{ column: "name", test: "notEmpty" }] },
  };
  assertEquals(
    foldedRowCount(filtered),
    3,
    "a filter hides rows from the view, not from the count",
  );
});

Deno.test("same table content: cells, rows, columns and files are news; the view is not", () => {
  const table = tableOf([{ name: "Tent", kg: "2" }, { name: "Stove" }]);
  assert(sameTableContent(table, table));
  assert(sameTableContent(table, structuredClone(table)));
  assert(!sameTableContent(table, tableOf([{ name: "Tent", kg: "3" }, { name: "Stove" }])));
  assert(!sameTableContent(table, tableOf([{ name: "Tent", kg: "2" }])));
  assert(!sameTableContent(table, { ...table, columns: [NAME, WEIGHT] }));
  assert(
    !sameTableContent(table, { ...table, columns: [NAME, { ...WEIGHT, name: "Mass" }, STATUS] }),
  );
  // A cell added or emptied, with the same count of rows.
  assert(
    !sameTableContent(
      table,
      tableOf([{ name: "Tent", kg: "2", status: "done" }, { name: "Stove" }]),
    ),
  );
  assert(!sameTableContent(table, tableOf([{ name: "Tent" }, { name: "Stove" }])));
  // A file attached to a row.
  const file = { asset: "a".repeat(64), name: "map.png", bytes: 1 };
  const withFile: TableData = {
    ...table,
    rows: [
      { ...(table.rows[0] ?? { id: "r0", order: "V0", cells: {} }), files: [file] },
      ...table.rows.slice(1),
    ],
  };
  assert(!sameTableContent(table, withFile));
  // How it is shown is not what it holds.
  assert(
    sameTableContent(table, {
      ...table,
      view: { layout: "cards", sort: { column: "name", direction: "ascending" } },
    }),
  );
});

Deno.test("same table content: a table of 100,000 cells is compared in a moment", () => {
  const columns: TableColumn[] = Array.from({ length: 50 }, (_, at) => ({
    id: `c${at}`,
    name: `C${at}`,
    type: "text" as const,
    order: `V${String(at).padStart(3, "0")}`,
  }));
  const cells = Object.fromEntries(columns.map((column) => [column.id, "x"]));
  const one = tableOf(Array.from({ length: 2_000 }, () => cells), columns);
  const other = structuredClone(one);
  const started = performance.now();
  assert(sameTableContent(one, other));
  // The last cell of the last row differs.
  const changed = tableOf(
    [...Array.from({ length: 1_999 }, () => cells), { ...cells, c49: "y" }],
    columns,
  );
  assert(!sameTableContent(one, changed));
  assertFasterThan(performance.now() - started, 500, "the time limit");
});

Deno.test("same table content: cells named like inherited properties are compared as cells", async () => {
  await expectPrototypeUntouched(() => {
    const one = tableOf([{ ["__proto__"]: "x" }, { constructor: "y" }]);
    const other = tableOf([{ ["__proto__"]: "x" }, { constructor: "z" }]);
    assert(!sameTableContent(one, other));
    assert(sameTableContent(one, structuredClone(one)));
  });
});

Deno.test("sticky: it does not fold, and a collapsed flag stored on one reads as open", () => {
  const board = Board.create();
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, collapsed: true });
  board.addBlock({ id: "n", kind: "note", x: 300, y: 0, w: 320, h: 180, collapsed: true });
  board.commit();
  // What is stored is untouched; what is read is open for the sticky and folded for the note.
  const stored = loroOf(board.document).getMap("blocks").get("s");
  assert(stored !== undefined);
  assertEquals(board.block("s")?.collapsed, false);
  assertEquals(board.block("n")?.collapsed, true);
  // Folding it again, as an older agent would, is refused by name (#1506), and it stays open.
  const refusal = assertThrows(() => board.setCollapsed("s", true), BoardError);
  assertEquals(refusal.problem, "bad_block");
  assertEquals(board.block("s")?.collapsed, false);
});
