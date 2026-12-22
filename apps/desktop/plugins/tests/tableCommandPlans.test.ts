/**
 * @module
 * The tables plugin's commands (`board.table.*`, ADR-0389) as the app's composition hands them in:
 * each plans edits the protocol accepts against a real board, each is the tables plugin's own, and
 * a registry that follows the plugins has none of them while the plugin is off, so an agent's
 * table tools are gone and a call is refused by name, while a table already stored stays as it
 * was. Hostile input (prototype names, look-alike letters, oversized lists) is refused before any
 * plan.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { parseClientMessage, type TableData } from "@notorious/protocol";
import { PluginHost, pluginOfCommand } from "@notorious/plugins";
import {
  createPluginRegistry,
  createRegistry,
  type EditCommand,
  InputError,
} from "@notorious/commands";
import type { TableCommand } from "@notorious/app/plugin";
import { TABLE_COMMANDS, TABLES_COMMANDS } from "@notorious/plugin-tables/commands";
import { CORE_PLUGIN_PACKAGES } from "../core.ts";

/**
 * Whether two unions of names hold the same names: the plugin's commands and the literal union
 * the page's rows are typed by (`TableCommand`) must never drift apart.
 */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/**
 * True only while the plugin's command names and `TableCommand` are the same names.
 */
const NAMED_ALIKE: Same<(typeof TABLE_COMMANDS)[number]["name"], TableCommand> = true;

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A good input for each table command, against the board `tableBoard` makes.
 */
const GOOD_INPUT: Readonly<Record<string, unknown>> = {
  "board.table.add": { id: "tnew", x: 4000, y: 0 },
  "board.table.column.add": { id: "tb", column: { name: "Cost", type: "number" } },
  "board.table.column.update": { id: "tb", column: "Name", type: "choice" },
  "board.table.column.move": { id: "tb", column: "due", before: "name" },
  "board.table.column.remove": { id: "tb", column: "due" },
  "board.table.row.add": { id: "tb", cells: [{ column: "Name", value: "Rope" }] },
  "board.table.row.move": { id: "tb", row: "r2", before: "r1" },
  "board.table.row.remove": { id: "tb", rows: ["r2"] },
  "board.table.cells.set": { id: "tb", cells: [{ row: "r1", column: "due", value: "2026-11-02" }] },
  "board.table.sort": { id: "tb", column: "Name", direction: "descending" },
  "board.table.filter": { id: "tb", filters: [{ column: "Name", test: "contains", value: "t" }] },
  "board.table.group": { id: "tb", column: "Name" },
  "board.table.layout": { id: "tb", layout: "cards" },
  "board.table.row.files": {
    id: "tb",
    row: "r2",
    files: [{ asset: `${"ef".repeat(32)}.pdf`, name: "plan.pdf", bytes: 10 }],
  },
  "board.table.row.cover": { id: "tb", row: "r1", asset: `${"ef".repeat(32)}.png` },
  "board.table.row.attach": {
    id: "tb",
    row: "r2",
    files: [{ asset: `${"ab".repeat(32)}.csv`, name: "stove.csv", bytes: 12 }],
  },
  "board.table.row.file.move": { id: "tb", row: "r1", asset: `${"ef".repeat(32)}.png`, to: 1 },
  "board.table.row.file.remove": { id: "tb", row: "r1", asset: `${"cd".repeat(32)}.pdf` },
};

/**
 * A table of a Name and a Due column and two rows, the first holding a picture and a manual.
 */
const TEST_TABLE: TableData = {
  columns: [
    { id: "name", name: "Name", type: "text", order: "V1" },
    { id: "due", name: "Due", type: "date", order: "V2" },
  ],
  rows: [
    {
      id: "r1",
      order: "V1",
      cells: { name: "Tent" },
      files: [
        { asset: `${"ef".repeat(32)}.png`, name: "tent.png", bytes: 10 },
        { asset: `${"cd".repeat(32)}.pdf`, name: "tent.pdf", bytes: 20 },
      ],
    },
    { id: "r2", order: "V2", cells: { name: "Stove" } },
  ],
};

/**
 * A board holding table tb, so every table command changes something.
 */
function tableBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "tb", kind: "table", x: 3000, y: 0, w: 360, h: 188, table: TEST_TABLE });
  return board;
}

Deno.test("table commands: each plans edits the protocol accepts", () => {
  const board = tableBoard();
  const commands: readonly EditCommand[] = TABLE_COMMANDS;
  for (const command of commands) {
    const input = command.input.read(GOOD_INPUT[command.name], "input");
    const operations = command.plan(input, board, { board: BOARD });
    assert(operations.length > 0, command.name);
    const parsed = parseClientMessage({
      type: "command",
      id: 1,
      board: BOARD,
      operations,
      note: null,
    });
    assert(parsed.ok, `${command.name}: ${parsed.ok ? "" : parsed.message}`);
  }
  assertEquals(Object.keys(GOOD_INPUT).length, TABLE_COMMANDS.length, "an input for each");
});

Deno.test("table commands: each is the tables plugin's, handed in once by the core's list", () => {
  assert(NAMED_ALIKE, "the page's TableCommand names every table command");
  for (const command of TABLES_COMMANDS.commands) {
    assertEquals(pluginOfCommand(command.name), "tables", command.name);
  }
  assertEquals(CORE_PLUGIN_PACKAGES.filter((plugin) => plugin.plugin === "tables").length, 1);
  // The shared packages declare none of them any more.
  const core = createRegistry();
  for (const command of TABLE_COMMANDS) assertEquals(core.get(command.name), undefined);
});

Deno.test("table commands: with the plugin off an agent's table tools are gone", () => {
  // The developer switch opens the tables, which the public alpha holds back (ADR-0403).
  const host = new PluginHost({ stored: new Map([["tables", false]]), openUnreleased: true });
  const registry = createPluginRegistry(host, CORE_PLUGIN_PACKAGES);
  for (const command of TABLE_COMMANDS) assertEquals(registry.get(command.name), undefined);
  assert(!registry.tools().some((tool) => tool.name.startsWith("board_table_")));
  host.set("tables", true);
  for (const command of TABLE_COMMANDS) assert(registry.get(command.name) !== undefined);
});

Deno.test("table commands: with the plugin off a pasted table makes nothing and says why", () => {
  // The developer switch opens the tables, which the public alpha holds back (ADR-0403).
  const host = new PluginHost({ stored: new Map([["tables", false]]), openUnreleased: true });
  const registry = createPluginRegistry(host, CORE_PLUGIN_PACKAGES);
  const fragment = { blocks: [{ kind: "note" }, { kind: "table", table: TEST_TABLE }] };
  const refused = registry.refusal("board.blocks.paste", { fragment });
  assert(refused !== null && refused.includes("tables plugin"), String(refused));
  const added = registry.refusal("board.block.add", { block: { kind: "table" } });
  assert(added !== null && added.includes("tables plugin"), String(added));
  host.set("tables", true);
  assertEquals(registry.refusal("board.blocks.paste", { fragment }), null);
});

Deno.test("table commands: hostile input is refused before anything is planned", async () => {
  const board = tableBoard();
  const before = JSON.stringify(board.block("tb")?.table);
  const registry = createRegistry([TABLES_COMMANDS]);
  const set = registry.get("board.table.cells.set");
  assert(set?.kind === "edit");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const input = { id: word, cells: [{ row: word, column: word, value: word }] };
      assertThrows(() => set.plan(set.input.read(input, "input"), board, { board: BOARD }));
    }
  });
  // Look-alike letters name no column, and a list past its limit is refused by its schema.
  const lookAlike = { id: "tb", cells: [{ row: "r1", column: "Nаme", value: "x" }] };
  assertThrows(() => set.plan(set.input.read(lookAlike, "input"), board, { board: BOARD }));
  const tooMany = { id: "tb", cells: Array.from({ length: 1_001 }, () => lookAlike.cells[0]) };
  assertThrows(() => set.input.read(tooMany, "input"), InputError);
  assertEquals(JSON.stringify(board.block("tb")?.table), before, "the stored table is untouched");
});

/**
 * A table that points at its dataset: the board holds its box and its view, and no columns or rows.
 */
function pointedBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "tp", kind: "table", x: 0, y: 0, w: 360, h: 188 });
  board.setContent("tp", { asset: "01JB8Q0000000000000000000A" });
  return board;
}

/**
 * Plans `name` with `input` against `board` and applies each table edit it plans.
 */
function runView(board: Board, name: string, input: unknown): string[] {
  const command = createRegistry([TABLES_COMMANDS]).get(name);
  assert(command?.kind === "edit", name);
  const operations = command.plan(command.input.read(input, "input"), board, { board: BOARD });
  for (const operation of operations) {
    if (operation.action === "tableEdit") board.editTable(operation.id, operation.edit);
  }
  return operations.map((operation) => operation.action);
}

Deno.test("table commands: the view of a table that shows a dataset names columns by id and fits nothing", () => {
  const board = pointedBoard();
  assertEquals(
    runView(board, "board.table.sort", { id: "tp", column: "c7", direction: "descending" }),
    [
      "tableEdit",
    ],
  );
  runView(board, "board.table.filter", {
    id: "tp",
    filters: [{ column: "c8", test: "contains", value: "tent" }],
  });
  runView(board, "board.table.group", { id: "tp", column: "c9" });
  assertEquals(runView(board, "board.table.layout", { id: "tp", layout: "cards" }), ["tableEdit"]);
  // The view is kept as it is though the board holds none of the columns it names.
  const block = board.block("tp");
  assertEquals(block?.table?.view, {
    sort: { column: "c7", direction: "descending" },
    filters: [{ column: "c8", test: "contains", value: "tent" }],
    group: "c9",
    layout: "cards",
  });
  assertEquals([block?.w, block?.h], [360, 188]);
  runView(board, "board.table.sort", { id: "tp", column: null });
  assertEquals(board.block("tp")?.table?.view?.sort, undefined);
});

Deno.test("table commands: a table that shows a dataset refuses a column that is no id, with the way to get one", () => {
  const board = pointedBoard();
  const words = [
    "Due date",
    "a b",
    "Nаme",
    "x".repeat(33),
    "",
    ...PROTOTYPE_WORDS.filter((word) => !/^[A-Za-z0-9-]+$/.test(word)),
  ];
  for (const word of words) {
    for (
      const [name, input] of [
        ["board.table.sort", { id: "tp", column: word }],
        ["board.table.filter", { id: "tp", filters: [{ column: word, test: "empty" }] }],
        ["board.table.group", { id: "tp", column: word }],
      ] as const
    ) {
      const command = createRegistry([TABLES_COMMANDS]).get(name);
      assert(command?.kind === "edit");
      let refused = "";
      try {
        command.plan(command.input.read(input, "input"), board, { board: BOARD });
      } catch (error) {
        refused = String(error instanceof Error ? error.message : error);
      }
      // An empty name is the schema's to refuse; every other names the id to use.
      const said = word === "" || refused.includes("by a column's id");
      assert(refused !== "" && said, `${name} took ${JSON.stringify(word)}`);
    }
  }
  assertEquals(board.block("tp")?.table?.view, undefined);
});

Deno.test("table commands: a table holding its data on the board still reads names and fits its box", () => {
  const board = tableBoard();
  const actions = runView(board, "board.table.sort", { id: "tb", column: "Name" });
  assertEquals(board.block("tb")?.table?.view?.sort?.column, "name");
  assert(actions.length >= 1);
  assertThrows(() => runView(board, "board.table.sort", { id: "tb", column: "nothing" }));
});
