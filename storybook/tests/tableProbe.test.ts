/**
 * @module
 * Tests for the table half of the keystroke probe (../scripts/tableProbe.ts, #1409): its table is
 * one a board takes, at the limits of 1,000 rows and 50 columns and under the 100,000 characters
 * of cells a table holds; the cell typed into is on the grid; and the page scripts carry the
 * table's data as data, never as code.
 */
// The table is the tables plugin's kind, joined as every process that reads a board joins it.
import "../../apps/desktop/plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import { TABLES_COMMANDS } from "@notorious/plugin-tables/commands";
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from "@notorious/protocol";
import {
  CARD_HELD,
  cardPointScript,
  cellPointScript,
  PROBE_CELL,
  PROBE_TABLE,
  PROBE_TABLE_COLUMNS,
  PROBE_TABLE_ROWS,
  PROBE_VIEW_CALLS,
  probeTableInput,
  tableAddScript,
  tableLayoutScript,
  tableViewScript,
} from "../scripts/tableProbe.ts";

Deno.test("table probe: its table is at the limits and one the board takes", () => {
  assertEquals([PROBE_TABLE_ROWS, PROBE_TABLE_COLUMNS], [MAX_TABLE_ROWS, MAX_TABLE_COLUMNS]);
  const input = probeTableInput(1_200);
  assertEquals([input.rows.length, input.columns.length, input.x], [1_000, 50, 1_200]);
  const characters = input.rows.flat().reduce((total, cell) => total + cell.length, 0);
  assert(characters <= 100_000, `${characters} characters`);
  const command = createRegistry([TABLES_COMMANDS]).edit("board.table.add");
  assert(command !== undefined);
  const read = command.input.read(input, "input");
  const edits = command.plan(read, Board.create(), { board: null });
  assert(edits.length > 0);
  assert(PROBE_CELL.row < PROBE_TABLE_ROWS && PROBE_CELL.column < PROBE_TABLE_COLUMNS);
  // A place that is not finite puts the table at the board's left edge.
  assertEquals(probeTableInput(Number.NaN).x, 0);
});

Deno.test("table probe: the page scripts carry the table's data as data", () => {
  const added = tableAddScript();
  assert(added.includes(JSON.stringify(PROBE_TABLE)));
  assert(added.includes('"board.table.add"'));
  assert(cellPointScript().includes(JSON.stringify(PROBE_TABLE)));
});

Deno.test("table probe: the agent's sort, filter and group each change the probe's table", () => {
  const registry = createRegistry([TABLES_COMMANDS]);
  const add = registry.edit("board.table.add");
  assert(add !== undefined);
  const made = add.plan(add.input.read(probeTableInput(0), "input"), Board.create(), {
    board: null,
  });
  const block = made.find((edit) => edit.action === "add");
  assert(block?.action === "add" && block.block.table !== undefined);
  const board = Board.create();
  board.addBlock({ ...block.block, id: PROBE_TABLE });
  assertEquals(PROBE_VIEW_CALLS.map((call) => call.command), [
    "board.table.sort",
    "board.table.filter",
    "board.table.group",
  ]);
  for (const call of PROBE_VIEW_CALLS) {
    const command = registry.edit(call.command);
    assert(command !== undefined, call.command);
    const edits = command.plan(command.input.read(call.input, "input"), board, { board: null });
    assert(edits.some((edit) => edit.action === "tableEdit"), call.command);
  }
  // Each script names its change as data; one past the list is no change.
  assert(tableViewScript(0).includes('"board.table.sort"'));
  assertEquals(tableViewScript(PROBE_VIEW_CALLS.length), "false");
  assertEquals(tableViewScript(-1), "false");
});

Deno.test("table probe: the cards case shows the table as cards, points at a card's field and holds it", () => {
  // The layout change is the toolbar's own command, naming the probe's table, sent as data.
  for (const layout of ["grid", "cards"] as const) {
    const script = tableLayoutScript(layout);
    assert(script.includes('"board.table.layout"'));
    assert(script.includes(JSON.stringify(PROBE_TABLE)));
    assert(script.includes(JSON.stringify(layout)));
  }
  const registry = createRegistry([TABLES_COMMANDS]);
  const layout = registry.edit("board.table.layout");
  assert(layout !== undefined);
  const read = layout.input.read({ id: PROBE_TABLE, layout: "cards" }, "input");
  assertEquals(Object(read), { id: PROBE_TABLE, layout: "cards" });
  // The point is the first card's second field: a gap in, under the title bar, a field down.
  const point = cardPointScript();
  assert(point.includes(JSON.stringify(PROBE_TABLE)));
  assert(point.includes("block.x + 12 + 30"));
  assert(point.includes("block.y + 44 + 12 + 24 + 12"));
  assert(CARD_HELD.includes('data-table-cell-layout="cards"'));
});
