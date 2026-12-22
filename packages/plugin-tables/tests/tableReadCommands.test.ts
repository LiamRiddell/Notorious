/**
 * @module
 * The tables plugin's row reads (#1677): both are in the plugin's commands, both are content
 * reads an agent scoped to one board is offered, both only read, and each refuses a bare asset
 * id and a window past its caps by its input.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { TABLES_COMMANDS } from "../commands.ts";
import { TABLE_READ_COMMANDS } from "../src/tableReadCommands.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const WINDOW = { board: BOARD, block: "t1", start: 0, count: 10, fields: ["name"] };

Deno.test("table reads: both are the plugin's own content reads, and only read", () => {
  const names = TABLES_COMMANDS.commands.map((command) => command.name);
  for (const command of TABLE_READ_COMMANDS) {
    assert(names.includes(command.name), command.name);
    assertEquals(command.kind, "vault");
    assertEquals(command.effect, "read");
    assertEquals(command.readsContent, true);
    assertEquals(command.boardScoped, true);
    assert(command.description.includes("END DATA"), "the description says how rows are fenced");
  }
  assertEquals(TABLE_READ_COMMANDS.map((command) => command.name), [
    "board.table.rows.read",
    "board.table.rows.query",
  ]);
});

Deno.test("table reads: an asset id, a window past its caps and prototype names are refused", () => {
  for (const command of TABLE_READ_COMMANDS) {
    command.input.read(WINDOW, "arguments");
    const hostile: unknown[] = [
      { ...WINDOW, asset: "01JB8Q00000000000000000DAT" },
      { ...WINDOW, count: 501 },
      { ...WINDOW, start: 1_000_001 },
      { ...WINDOW, fields: Array.from({ length: 101 }, (_, at) => `f${at}`) },
      { ...WINDOW, board: "../../outside" },
      ...PROTOTYPE_WORDS.map((word) => ({ ...WINDOW, [word]: 1 })),
    ];
    for (const input of hostile) {
      assertThrows(() => command.input.read(input, "arguments"), Error, undefined, command.name);
    }
  }
  // Only the query sorts and filters.
  const [read, query] = TABLE_READ_COMMANDS;
  const sorted = { ...WINDOW, sort: [{ field: "name", descending: true }] };
  assertThrows(() => read?.input.read(sorted, "arguments"));
  query?.input.read(sorted, "arguments");
});
