/**
 * @module
 * The search index reads a table's stored words with the tables plugin composed (#1480,
 * ADR-0331, ADR-0368): its column names as title words and each row as a line of its cells, an
 * edited cell, a removed row and a renamed column as they now are, the board's diff naming the
 * table, the host finding a word in a cell, and a board of 10,000 pasted tables. The index reads
 * the stored table data through the core's readers (`tableText.ts`), whatever the plugin's
 * switch; the board reads a table's parts once the plugin's definition joins, as every process
 * that reads a board joins it (`apps/desktop/plugins/model.ts`). The words alone are the search
 * package's own test (`packages/search/tests/tableText.test.ts`).
 */
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { Board, boardChangesSince, boardVersion, CrdtDocument } from "@notorious/model";
import { type TableColumn, type TableData } from "@notorious/protocol";
import { searchBlocksOf, SearchHost } from "@notorious/search";

const BOARD = "01JB8Q00000000000000000BEN";
const VAULT = "01JB8Q00000000000000000VAT";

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
function boardWith(table: TableData = sample()): Board {
  const board = Board.create();
  board.addBlock({ id: "t", kind: "table", x: 0, y: 0, w: 480, h: 220, title: "Kit", table });
  board.commit("table");
  return board;
}

/**
 * The index entry for table `t` of `board`.
 */
function entryOf(board: Board) {
  const entry = searchBlocksOf(board).find((block) => block.id === "t");
  assert(entry !== undefined);
  return entry;
}

Deno.test("table text: a column's name is a title word and each row is a line of its cells", () => {
  const entry = entryOf(boardWith());
  assertEquals(entry.kind, "table");
  assertEquals(entry.title, "Kit Item Weight Status");
  // A choice reads by its name, a row's file by its file name, an empty cell as nothing.
  assertEquals(entry.text, "Tent\t2.4\tDone\nStove\t10\tTo do\nMap\t\t\troute.pdf");
});

Deno.test("table text: an edited cell, a removed row and a renamed column read as they now are", () => {
  const board = boardWith();
  board.editTable("t", { change: "cell", row: "r1", column: "item", value: "Lantern" });
  board.editTable("t", { change: "rowRemove", row: "r2" });
  board.editTable("t", {
    change: "column",
    column: { id: "kg", name: "Mass", type: "number", order: "V2" },
  });
  board.commit("edits");
  const entry = entryOf(board);
  assertEquals(entry.title, "Kit Item Mass Status");
  assert(entry.text.includes("Lantern") && !entry.text.includes("Tent"));
  assert(!entry.text.includes("Stove"));
});

Deno.test("table text: the board's diff names the table for a cell, a row and a column changed", () => {
  const board = boardWith();
  // The blocks the diff names for one change, read from a copy of the board's history.
  const names = (change: () => void): string[] => {
    const version = boardVersion(board.document);
    change();
    board.commit("change");
    const copy = CrdtDocument.create();
    copy.import(board.document.exportSnapshot());
    return [...(boardChangesSince(copy, version)?.blocks ?? [])];
  };
  assertEquals(
    names(() => board.editTable("t", { change: "cell", row: "r1", column: "item", value: "A" })),
    ["t"],
  );
  assertEquals(
    names(() =>
      board.editTable("t", { change: "row", row: "r9", order: "V9", cells: { item: "B" } })
    ),
    ["t"],
  );
  assertEquals(names(() => board.editTable("t", { change: "rowRemove", row: "r9" })), ["t"]);
  assertEquals(
    names(() => board.editTable("t", { change: "column", column: { ...WEIGHT, name: "Mass" } })),
    ["t"],
  );
  assertEquals(names(() => board.editTable("t", { change: "columnRemove", column: "status" })), [
    "t",
  ]);
});

/**
 * Sends `board`'s history to `host`, whole or only the blocks `only` names.
 */
function send(host: SearchHost, board: Board, only: string[] | null, id: number): void {
  const state = board.document.exportSnapshot();
  host.receive({ type: "search.board", id, board: BOARD, vault: VAULT, state, only }, id);
}

/**
 * The ids a query found.
 */
function found(replies: unknown[], host: SearchHost, text: string): string[] {
  host.receive(
    { type: "search.query", id: 99, query: text, limit: 20, boards: null, kinds: null },
    99,
  );
  const reply = replies.at(-1);
  assert(
    typeof reply === "object" && reply !== null && "hits" in reply && Array.isArray(reply.hits),
  );
  return reply.hits.map((hit: { id: string }) => hit.id);
}

Deno.test("table text: the host finds a word in a cell and reads the table again when only it changed", () => {
  const replies: unknown[] = [];
  const host = new SearchHost((reply) => replies.push(reply));
  const board = boardWith();
  send(host, board, null, 1);
  assertEquals(found(replies, host, "stove"), ["t"]);
  assertEquals(found(replies, host, "weight"), ["t"]);
  board.editTable("t", { change: "cell", row: "r2", column: "item", value: "Lantern" });
  board.commit("edit");
  send(host, board, ["t"], 2);
  assertEquals(found(replies, host, "lantern"), ["t"]);
  assertEquals(found(replies, host, "stove"), []);
});

Deno.test("table text: a board of 10,000 pasted tables is read, and each is found", () => {
  const board = Board.create();
  // One table is the needle in ten thousand, each a pasted copy of the same table.
  const tableOf = (word: string): TableData => ({
    columns: [ITEM],
    rows: [{ id: "r1", order: "V1", cells: { item: word } }],
  });
  for (let at = 0; at < 10_000; at++) {
    const place = { x: (at % 100) * 500, y: Math.floor(at / 100) * 300, w: 480, h: 220 };
    const table = tableOf(at === 9_999 ? "needle" : "hay");
    board.addBlock({ id: `t${at}`, kind: "table", ...place, title: "Kit", table });
  }
  board.commit("pasted");
  const blocks = searchBlocksOf(board);
  assertEquals(blocks.length, 10_000);
  assertEquals(blocks.filter((block) => block.text.includes("needle")).map((block) => block.id), [
    "t9999",
  ]);
});
