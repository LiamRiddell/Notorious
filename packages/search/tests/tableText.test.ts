/**
 * @module
 * The words of a table in the search index (#1480): a word in one cell, a cell edited, a row
 * removed, a column renamed, a table at its limits, and hostile text in cells. The diff of a
 * board's history names the table for every change to its parts, so a reader that reads only
 * what changed reads the table again.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  MAX_CELL_TEXT,
  MAX_SEARCH_TEXT,
  MAX_SEARCH_TITLE,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  parseSearchRequest,
  type TableColumn,
  type TableData,
} from "@notorious/protocol";
import { searchBlockOf } from "../src/boardText.ts";
import { tableWordsOf } from "../src/tableText.ts";

/**
 * Characters that are hard to see in source, named by their code points.
 */
const LINE_SEPARATOR = String.fromCodePoint(0x2028);
const REPLACEMENT = String.fromCodePoint(0xfffd);
const CYRILLIC_ADMIN = `${String.fromCodePoint(0x430)}dmin`;

const BOARD = "01JB8Q00000000000000000BEN";

const ITEM: TableColumn = { id: "item", name: "Item", type: "text", order: "V1" };
const WEIGHT: TableColumn = { id: "kg", name: "Weight", type: "number", order: "V2" };
const STATUS: TableColumn = {
  id: "status",
  name: "Status",
  type: "choice",
  order: "V3",
  choices: [{ id: "todo", name: "To do", color: "gray" }, { id: "done", name: "Done" }],
};

/**
 * A table of three columns and three rows, the last holding a file.
 */
function sample(): TableData {
  return {
    columns: [ITEM, WEIGHT, STATUS],
    rows: [
      { id: "r1", order: "V1", cells: { item: "Tent", kg: "2.4", status: "done" } },
      { id: "r2", order: "V2", cells: { item: "Stove", kg: "10", status: "todo" } },
      {
        id: "r3",
        order: "V3",
        cells: { item: "Map" },
        files: [{ asset: `${"a".repeat(64)}.pdf`, name: "route.pdf", bytes: 10 }],
      },
    ],
  };
}

/**
 * A board holding table `t` made from `table`, committed.
 */
Deno.test("table text: a table with nothing in it has only its title, and an empty row adds no line", () => {
  assertEquals(tableWordsOf({ columns: [], rows: [] }, 100), { names: [], lines: [] });
  const empty = tableWordsOf({ columns: [ITEM], rows: [{ id: "r", order: "V1", cells: {} }] }, 100);
  assertEquals(empty, { names: ["Item"], lines: [] });
  const entry = searchBlockOf(
    { id: "t", kind: "table", title: "", text: "", table: undefined },
    new Map(),
  );
  assertEquals([entry.title, entry.text], ["", ""]);
  assertEquals(
    searchBlockOf(
      { id: "t", kind: "table", title: "", text: "", table: { columns: [], rows: [] } },
      new Map(),
    ),
    { id: "t", kind: "table", title: "", text: "" },
  );
});

Deno.test("table text: a cell's line breaks and tabs never split its row", () => {
  const table: TableData = {
    columns: [ITEM, WEIGHT],
    rows: [{ id: "r", order: "V1", cells: { item: `a\nb\tc${LINE_SEPARATOR}d\r\ne`, kg: "1" } }],
  };
  assertEquals(tableWordsOf(table, 100).lines, ["a b c d e\t1"]);
});

Deno.test("table text: a table at its limits is cut to the text the index reads, on a whole character", () => {
  const columns = Array.from({ length: MAX_TABLE_COLUMNS }, (_unused, at): TableColumn => ({
    id: `c${at}`,
    name: `Column ${at}`,
    type: "text",
    order: `V${String(at).padStart(2, "0")}`,
  }));
  const cell = "\u{1F600}".repeat(MAX_CELL_TEXT / 2);
  const rows = Array.from({ length: MAX_TABLE_ROWS }, (_unused, at) => ({
    id: `r${at}`,
    order: `V${String(at).padStart(4, "0")}`,
    cells: Object.fromEntries(columns.map((column) => [column.id, cell])),
  }));
  const block = searchBlockOf(
    { id: "t", kind: "table", title: "Big", text: "", table: { columns, rows } },
    new Map(),
  );
  assert(block.text.length <= MAX_SEARCH_TEXT);
  assert(block.text.isWellFormed() && !block.text.includes(REPLACEMENT));
  assert(block.title.length <= MAX_SEARCH_TITLE && block.title.startsWith("Big Column 0"));
  assert(
    parseSearchRequest({ type: "search.blocks", id: 1, board: BOARD, set: [block], removed: [] })
      .ok,
  );
});

Deno.test("table text: the table's own text and tags come first and the rows take the room left", () => {
  const block = searchBlockOf(
    {
      id: "t",
      kind: "table",
      title: "",
      text: "x".repeat(MAX_SEARCH_TEXT - 10),
      tags: ["t1"],
      table: sample(),
    },
    new Map([["t1", "Risk"]]),
  );
  assertEquals(block.text.length <= MAX_SEARCH_TEXT, true);
  assert(block.text.includes("Risk"));
  // Only part of the first row fits; nothing is cut mid character.
  assert(block.text.isWellFormed());
  const full = searchBlockOf(
    { id: "t", kind: "table", title: "", text: "x".repeat(MAX_SEARCH_TEXT), table: sample() },
    new Map(),
  );
  assertEquals(full.text.length, MAX_SEARCH_TEXT);
});

Deno.test("table text: hostile cells are only words", async () => {
  await expectPrototypeUntouched(() => {
    const words = [...PROTOTYPE_WORDS, "<script>alert(1)</script>", CYRILLIC_ADMIN, ...TEXT_EDGES];
    const table: TableData = {
      columns: [ITEM],
      rows: words.map((word, at) => ({ id: `r${at}`, order: `V${at}`, cells: { item: word } })),
    };
    const block = searchBlockOf({ id: "t", kind: "table", title: "", text: "", table }, new Map());
    assert(block.text.isWellFormed() && block.title.isWellFormed());
    assert(block.text.includes("__proto__") && block.text.includes("<script>"));
    return Promise.resolve();
  });
});
