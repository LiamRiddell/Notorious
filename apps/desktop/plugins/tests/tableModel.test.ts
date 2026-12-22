/**
 * @module
 * Tests of the table (#1250, ADR-0331): what its cells mean by type, the rows its view shows, how
 * the board keeps its parts (strict on write, lenient on read, two writers merging), and what each
 * export writes. Hostile input throughout: prototype names, look-alike letters, script-shaped text,
 * oversized tables and malformed stored parts.
 *
 * Proved with the app's composition, which joins the tables plugin's definition first (ADR-0368);
 * a table's values alone are the model's own test (`packages/model/tests/tableValues.test.ts`).
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroDoc, LoroMap } from "loro-crdt";
import {
  Board,
  BoardError,
  boardToCsv,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  documentFromRoots,
  exportBoard,
  fragmentOf,
  importJsonCanvas,
  picturesOf,
  readFragment,
  readGoldenFixture,
  rowFilesOf,
} from "@notorious/model";
import { plainFragmentSource } from "@notorious/model/fragment";
import { copyTable, rowFilePath, withTableChange } from "@notorious/model/blocks";
import {
  MAX_CELL_TEXT,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  type TableColumn,
  type TableData,
} from "@notorious/protocol";
import { TABLE, tableMarkdown, tableRows } from "@notorious/plugin-tables/model";

/**
 * The board's stored document read as Loro reads it: a copy made from everything it holds.
 */
function loroOf(document: CrdtDocument): LoroDoc {
  const copy = new LoroDoc();
  copy.import(document.exportSince(null));
  return copy;
}

const TEXT: TableColumn = { id: "name", name: "Name", type: "text", order: "V1" };
const NUMBER: TableColumn = { id: "kg", name: "Weight", type: "number", order: "V2" };
const DATE: TableColumn = { id: "due", name: "Due", type: "date", order: "V3" };
const CHOICE: TableColumn = {
  id: "status",
  name: "Status",
  type: "choice",
  order: "V4",
  choices: [{ id: "todo", name: "To do", color: "gray" }, { id: "done", name: "Done" }],
};
const PERSON: TableColumn = { id: "who", name: "Owner", type: "person", order: "V5" };
const LINK: TableColumn = { id: "url", name: "Link", type: "link", order: "V6" };

/**
 * A table of every type with three rows.
 */
function sample(): TableData {
  return {
    columns: [TEXT, NUMBER, DATE, CHOICE, PERSON, LINK],
    rows: [
      {
        id: "r1",
        order: "V1",
        cells: { name: "Tent", kg: "2.4", status: "done", due: "2026-11-02" },
      },
      { id: "r2", order: "V2", cells: { name: "Stove", kg: "10", status: "todo" } },
      { id: "r3", order: "V3", cells: { name: "Map", who: "Ana", url: "https://example.com/map" } },
    ],
  };
}

/**
 * A board holding table t made from `table`.
 */
function boardWith(table: TableData = sample()): Board {
  const board = Board.create();
  board.addBlock({ id: "t", kind: "table", x: 0, y: 0, w: 480, h: 220, title: "Kit", table });
  return board;
}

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
function foldedTable(
  rows: readonly Record<string, string>[],
  columns: readonly TableColumn[] = [NAME, WEIGHT, STATUS],
): TableData {
  return {
    columns,
    rows: rows.map((cells, at) => ({ id: `r${at}`, order: `V${at}`, cells })),
  };
}

Deno.test("table board: a table keeps its columns, rows, cells, files and view", () => {
  const board = boardWith({
    ...sample(),
    rows: [{
      ...(sample().rows[0] ?? { id: "r1", order: "V1", cells: {} }),
      files: [{ asset: `${"b".repeat(64)}.png`, name: "tent.png", bytes: 10, cover: true }],
    }],
    view: { group: "status", layout: "cards" },
  });
  const table = board.block("t")?.table;
  assertEquals(table?.columns.map((column) => column.id), [
    "name",
    "kg",
    "due",
    "status",
    "who",
    "url",
  ]);
  assertEquals(table?.rows[0]?.cells, {
    name: "Tent",
    kg: "2.4",
    status: "done",
    due: "2026-11-02",
  });
  assertEquals(table?.rows[0]?.files?.[0]?.cover, true);
  assertEquals(table?.view, { group: "status", layout: "cards" });
  // A block of another kind holds no table, and reads without one.
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  assertEquals(board.block("s")?.table, undefined);
  assertEquals(board.blocks().get("t")?.table, table);
});

Deno.test("table board: each change edits its part, and refusals name what is wrong", () => {
  const board = boardWith();
  board.editTable("t", { change: "cell", row: "r2", column: "kg", value: "12.5" });
  board.editTable("t", { change: "cell", row: "r1", column: "name", value: null });
  board.editTable("t", { change: "row", row: "r4", order: "V0", cells: { name: "Rope" } });
  board.editTable("t", { change: "rowRemove", row: "r3" });
  board.editTable("t", { change: "columnRemove", column: "url" });
  board.editTable("t", {
    change: "column",
    column: { id: "n2", name: "Notes", type: "text", order: "V9" },
    cells: { r2: "Gas", gone: "never written" },
  });
  board.editTable("t", {
    change: "view",
    view: { sort: { column: "kg", direction: "ascending" } },
  });
  const table = board.block("t")?.table;
  assertEquals(table?.rows.map((row) => row.id), ["r4", "r1", "r2"]);
  assertEquals(table?.rows[2]?.cells, { name: "Stove", kg: "12.5", status: "todo", n2: "Gas" });
  assertEquals(table?.rows[1]?.cells["name"], undefined);
  assertEquals(table?.columns.some((column) => column.id === "url"), false);
  const refused = (edit: Parameters<Board["editTable"]>[1], problem: string, words: string) => {
    const error = assertThrows(() => board.editTable("t", edit), BoardError, words);
    assertEquals(error.problem, problem);
  };
  refused({ change: "cell", row: "r9", column: "kg", value: "1" }, "missing", "no row r9");
  refused({ change: "cell", row: "r2", column: "__proto__", value: "1" }, "missing", "no column");
  refused({ change: "cell", row: "r2", column: "kg", value: "heavy" }, "bad_block", "number");
  refused({ change: "cell", row: "r2", column: "status", value: "To do" }, "bad_block", "choice");
  refused({ change: "rowRemove", row: "r9" }, "missing", "no row r9");
  refused({ change: "view", view: { group: "gone" } }, "missing", "no column gone");
  refused({ change: "files", row: "r9", files: [] }, "missing", "no row r9");
  // A block that is not a table takes no table edit.
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  assertThrows(
    () => board.editTable("s", { change: "rowRemove", row: "r1" }),
    BoardError,
    "holds no table",
  );
  assertThrows(
    () => board.editTable("nobody", { change: "rowRemove", row: "r1" }),
    BoardError,
    "no block",
  );
});

Deno.test("table board: a table past its limits is refused whole, never half written", () => {
  const columns = Array.from({ length: MAX_TABLE_COLUMNS }, (_, at): TableColumn => ({
    id: `c${at}`,
    name: `C${at}`,
    type: "text",
    order: `V${at}`,
  }));
  const board = boardWith({ columns, rows: [] });
  assertThrows(
    () =>
      board.editTable("t", {
        change: "column",
        column: { id: "more", name: "", type: "text", order: "Z" },
      }),
    BoardError,
    "at most 50 columns",
  );
  // A hundred thousand characters of cells at most, counted across the table.
  const wide = boardWith({ columns: [TEXT], rows: [] });
  for (let at = 0; at < 100; at++) {
    wide.editTable("t", {
      change: "row",
      row: `r${at}`,
      order: `V${at}`,
      cells: { name: "x".repeat(MAX_CELL_TEXT) },
    });
  }
  assertThrows(
    () => wide.editTable("t", { change: "row", row: "over", order: "Z", cells: { name: "x" } }),
    BoardError,
    "characters of cells",
  );
  assertEquals(wide.block("t")?.table?.rows.length, 100);
  // Table data on a kind that holds none, or naming a column it lacks, adds nothing.
  const board2 = Board.create();
  assertThrows(
    () => board2.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 1, h: 1, table: sample() }),
    BoardError,
    "holds no table",
  );
  assertThrows(
    () =>
      board2.addBlock({
        id: "t",
        kind: "table",
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        table: { columns: [], rows: [{ id: "r1", order: "V1", cells: { ghost: "x" } }] },
      }),
    BoardError,
    "column ghost",
  );
  assertEquals(board2.block("t"), undefined);
  assertEquals(MAX_TABLE_ROWS, 1_000);
});

Deno.test("table board: a hostile stored table reads what it can and nothing it should not", () => {
  const reread = boardWith();
  const block = loroOf(reread.document).getMap("blocks").get("t");
  assert(block instanceof LoroMap);
  // Parts the board's own writes never make, as an older or hostile writer could leave them.
  block.set("table.c.__proto__", { name: "x", type: "text", order: "V1" });
  block.set("table.c.bad", "not an object");
  block.set("table.c.odd", { name: "Odd", type: "spreadsheet", order: "V1" });
  block.set("table.v.r1", "no column");
  block.set("table.v.ghost.name", "no row");
  block.set("table.v.r1.name.extra", "too many parts");
  block.set("table.r.r\u0430", "V9");
  block.set("table.view", { group: 7 });
  block.set("table.f.r1", [{ asset: "../../etc/passwd", name: "x", bytes: 1 }]);
  const table = reread.block("t")?.table;
  assertEquals(table?.columns.map((column) => column.id), [
    "name",
    "kg",
    "due",
    "status",
    "who",
    "url",
  ]);
  assertEquals(table?.rows.map((row) => row.id), ["r1", "r2", "r3"]);
  assertEquals(table?.rows[0]?.files, undefined);
  assertEquals(table?.view, undefined);
});

Deno.test("table board: two writers adding rows and setting cells at once both keep theirs", () => {
  const one = boardWith();
  one.commit("made");
  const copy = CrdtDocument.create();
  copy.import(one.document.exportSince(null));
  const two = Board.open(copy);
  one.editTable("t", { change: "row", row: "a", order: "W1", cells: { name: "From one" } });
  one.editTable("t", { change: "cell", row: "r1", column: "kg", value: "3" });
  one.commit("one");
  two.editTable("t", { change: "row", row: "b", order: "W1", cells: { name: "From two" } });
  two.editTable("t", { change: "cell", row: "r1", column: "name", value: "Big tent" });
  two.editTable("t", { change: "cell", row: "r2", column: "kg", value: "11" });
  two.commit("two");
  one.document.import(two.document.exportSince(null));
  two.document.import(one.document.exportSince(null));
  const left = one.block("t")?.table;
  assertEquals(left, two.block("t")?.table);
  // Both new rows, in one order on both replicas (the same key, then by id).
  assertEquals(left?.rows.slice(-2).map((row) => row.id), ["a", "b"]);
  assertEquals(left?.rows[0]?.cells["kg"], "3");
  assertEquals(left?.rows[0]?.cells["name"], "Big tent");
});

Deno.test("table exports: Markdown, CSV and JSON Canvas write every row, escaped", () => {
  const hostile: TableData = {
    columns: [TEXT, CHOICE],
    rows: [
      { id: "r1", order: "V1", cells: { name: "a | b\nc \\ d", status: "done" } },
      { id: "r2", order: "V2", cells: { name: '=HYPERLINK("http://evil")' } },
    ],
    view: { filters: [{ column: "name", test: "empty" }] },
  };
  assertEquals(tableMarkdown(hostile).split("\n"), [
    "| Name | Status |",
    "| --- | --- |",
    "| a \\| b<br>c \\\\ d | Done |",
    '| =HYPERLINK("http://evil") |  |',
  ]);
  assertEquals(tableRows(hostile)[0], ["Name", "Status"]);
  const board = boardWith(hostile);
  const exported = {
    name: "Trip",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const markdown = boardToMarkdown(exported);
  assert(
    markdown.some((file) => file.name === "Kit.md" && file.text.startsWith("# Kit\n\n| Name")),
  );
  const csv = boardToCsv(exported);
  const own = csv.find((file) => file.name === "Kit.csv");
  assert(own !== undefined, csv.map((file) => file.name).join());
  // A filter never hides a row from an export, and a formula is written as text.
  assert(own.text.includes(`"'=HYPERLINK(""http://evil"")"`), own.text);
  assert(csv.some((file) => file.name === "Tables.csv" && file.text.includes('"Kit","2","2"')));
  const canvas = JSON.parse(boardToJsonCanvas(exported));
  const node = canvas.nodes[0];
  assertEquals(node.notorious.kind, "table");
  const back = TABLE.formats.jsonCanvas.read(node, { id: "t2", x: 0, y: 0, w: 480, h: 220 });
  assertEquals(back?.table, board.block("t")?.table);
  // A node whose table does not read is no table.
  const broken = { ...node, notorious: { ...node.notorious, table: { columns: "x" } } };
  assertEquals(TABLE.formats.jsonCanvas.read(broken, { id: "t3", x: 0, y: 0, w: 1, h: 1 }), null);
  assertEquals(tableMarkdown({ columns: [], rows: [] }), "_This table has no columns._");
});

Deno.test("table fragment: a copy carries the table, and table data on another kind is refused", () => {
  const board = boardWith();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["t"], null);
  assert(made.ok);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals(read.fragment.blocks[0]?.table, board.block("t")?.table);
  const forged = JSON.parse(JSON.stringify(made.fragment));
  forged.blocks[0].kind = "sticky";
  const refused = readFragment(forged);
  assert(!refused.ok);
  assert(refused.message.includes("holds no table"), refused.message);
});

Deno.test("table exports: a row's files leave beside the table, linked by Markdown, named by CSV", () => {
  const picture = `${"a".repeat(64)}.png`;
  const paper = `${"b".repeat(64)}.pdf`;
  const data: TableData = {
    columns: [TEXT],
    rows: [
      {
        id: "r1",
        order: "V1",
        cells: { name: "Tent" },
        files: [
          { asset: picture, name: "site [1].png", bytes: 10, width: 4, height: 3, cover: true },
          { asset: paper, name: "plan|b.pdf", bytes: 20 },
        ],
      },
      { id: "r2", order: "V2", cells: { name: "Stove" } },
    ],
  };
  assertEquals(rowFilePath(picture), `images/${picture}`);
  assertEquals(rowFilePath(paper), `files/${paper}`);
  assertEquals(tableMarkdown(data).split("\n"), [
    "| Name | Files |",
    "| --- | --- |",
    `| Tent | [site \\[1\\].png](images/${picture}), [plan\\|b.pdf](files/${paper}) |`,
    "| Stove |  |",
  ]);
  assertEquals(tableRows(data)[0], ["Name", "Files", "File paths"]);
  assertEquals(tableRows(data)[1], [
    "Tent",
    "site [1].png, plan|b.pdf",
    `images/${picture}, files/${paper}`,
  ]);
  const board = boardWith(data);
  const blocks = [...board.blocks().values()];
  assertEquals(picturesOf(blocks), [picture]);
  assertEquals(rowFilesOf(blocks), [paper]);
  // Each export carries the picture in images/ and the PDF in files/, read from the vault.
  const exported = { name: "Trip", blocks, connectors: [], results: new Map() };
  for (const format of ["markdown", "csv", "canvas"] as const) {
    const copies = exportBoard(exported, format).filter((file) => file.asset !== undefined);
    assertEquals(copies.map((file) => file.name), [`images/${picture}`, `files/${paper}`], format);
  }
});

Deno.test("table fold: the definition folds, and a folded table keeps every cell it holds", () => {
  assertEquals(TABLE.fields.collapsible, true);
  const board = Board.create();
  const table = foldedTable([{ name: "Tent", kg: "2.4" }, { name: "Stove" }]);
  board.addBlock({ id: "t", kind: "table", x: 0, y: 0, w: 480, h: 220, title: "Kit", table });
  board.setCollapsed("t", true);
  board.commit();
  const block = board.block("t");
  assertEquals(block?.collapsed, true);
  // The stored size is untouched, so expanding gives the table back as it was.
  assertEquals([block?.w, block?.h], [480, 220]);
  assertEquals(block?.table?.rows.length, 2);
  assertEquals(block?.table?.rows[0]?.cells["name"], "Tent");
  board.setCollapsed("t", false);
  assertEquals(board.block("t")?.collapsed, false);
});

Deno.test("table fold: every export writes the whole table, and JSON Canvas records the fold", () => {
  const board = Board.create();
  const table = foldedTable([{ name: "Tent", kg: "2.4" }, { name: "Stove", kg: "1" }]);
  board.addBlock({ id: "t", kind: "table", x: 0, y: 0, w: 480, h: 220, title: "Kit", table });
  board.setCollapsed("t", true);
  board.commit();
  const exported = {
    name: "Trip",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const markdown = boardToMarkdown(exported).find((file) => file.name === "Kit.md");
  assert(markdown?.text.includes("| Tent | 2.4 |"), markdown?.text);
  assert(markdown?.text.includes("| Stove | 1 |"), markdown?.text);
  const csv = boardToCsv(exported).find((file) => file.name === "Kit.csv");
  assert(csv?.text.includes("Tent") && csv.text.includes("Stove"), csv?.text);
  const canvas = JSON.parse(boardToJsonCanvas(exported));
  const node = canvas.nodes[0];
  assertEquals(node.notoriousCollapsed, true);
  assertEquals([node.width, node.height], [480, 220], "the full size, not the header's");
  assertEquals(node.notorious.table.rows.length, 2);
  // An import reads the fold and the table back.
  const imported = importJsonCanvas(JSON.stringify(canvas));
  assert(imported.ok);
  const [back] = imported.blocks;
  assertEquals(back?.kind, "table");
  assertEquals(back?.collapsed, true);
});

Deno.test("table change: worked out without the board, as the board applies it", () => {
  let table = sample();
  table = withTableChange(table, { change: "cell", row: "r1", column: "kg", value: "9" });
  table = withTableChange(table, {
    change: "row",
    row: "r0",
    order: "U",
    cells: { name: "First" },
  });
  table = withTableChange(table, { change: "columnRemove", column: "url" });
  table = withTableChange(table, { change: "view", view: { layout: "cards" } });
  const board = boardWith();
  board.editTable("t", { change: "cell", row: "r1", column: "kg", value: "9" });
  board.editTable("t", { change: "row", row: "r0", order: "U", cells: { name: "First" } });
  board.editTable("t", { change: "columnRemove", column: "url" });
  board.editTable("t", { change: "view", view: { layout: "cards" } });
  assertEquals(table, board.block("t")?.table);
  // A copy is the same table in lists of its own.
  const copy = copyTable(table);
  assertEquals(copy, table);
  copy.rows.pop();
  assertEquals(table.rows.length, 4);
});

Deno.test("tables: the board fixture reads its table with the plugin's definition", async () => {
  // The schema 1 fixture holds a table, which reads with its columns, rows and view.
  const fixtures = new URL("../../../../packages/model/tests/fixtures/boards/", import.meta.url);
  const fixture = readGoldenFixture(await Deno.readTextFile(new URL("v001.json", fixtures)));
  const board = Board.open(documentFromRoots(fixture.roots));
  const table = board.block("tb1")?.table;
  assertEquals(table?.columns.map((column) => column.id), ["name", "status", "due"]);
  assertEquals(table?.rows.map((row) => row.cells["name"]), ["Write the plan", "Ship it"]);
  assertEquals(table?.rows[0]?.files?.[0]?.cover, true);
  assertEquals(table?.view, { sort: { column: "due", direction: "ascending" }, group: "status" });
});
