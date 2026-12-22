/**
 * @module
 * A change to a table's cells, rows, columns or files names the table in the activity stream
 * (#1480), though such a change takes no hold of the table, so the search index reads the table
 * again and a word typed into a cell is found. Hostile cases: a table edit on a table another
 * writer holds in place, an edit on something that is no table, and a refused edit, which reports
 * nothing.
 *
 * The table's commands are the tables plugin's (ADR-0389), so the server here is made with them,
 * as the app's board worker is.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import type { ActivityChange, CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { TABLES_COMMANDS } from "@notorious/plugin-tables/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board whose reported changes are kept, and one agent subscribed to it.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry([TABLES_COMMANDS]) });
  const reported: ActivityChange[] = [];
  const actor = server.openBoard(BOARD, Board.create(), undefined, (changes) => {
    reported.push(...changes);
  });
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const agent = new CollaborationClient(clientEnd);
  const hello = agent.hello({ kind: "agent", name: "Planner" });
  await settle();
  await hello;
  const subscribed = agent.subscribe(BOARD);
  await settle();
  await subscribed;
  // Runs `calls`, lets the batch go out and the changes be reported, and answers the reply.
  const run = async (calls: CommandCall[]) => {
    const request = agent.run(BOARD, calls);
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    const reply = await request;
    // The batch is reported once it has gone out.
    clock.advance(BATCH_MS);
    await settle();
    return reply;
  };
  return { actor, reported, run, agent, clock };
}

/**
 * A call of `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

Deno.test("table activity: a table added, a cell set, a row added and removed, all name the table", async () => {
  const { actor, reported, run } = await setup();
  // Each edit of a different part of the table is one change that names the table alone.
  assert(
    (await run([call("board.table.add", { id: "t", x: 0, y: 0, title: "Kit" })])).type === "done",
  );
  assertEquals(reported.at(-1)?.blocks, ["t"]);
  const first = actor.board.block("t")?.table?.rows[0]?.id ?? "";
  for (
    const edit of [
      call("board.table.cells.set", {
        id: "t",
        cells: [{ row: first, column: "Name", value: "x" }],
      }),
      call("board.table.row.add", { id: "t", cells: [{ column: "Name", value: "Tent" }] }),
      call("board.table.row.remove", { id: "t", rows: [first] }),
      call("board.table.column.add", { id: "t", column: { name: "Cost", type: "number" } }),
    ]
  ) {
    const before = reported.length;
    const reply = await run([edit]);
    assert(reply.type === "done", reply.type === "refused" ? reply.message : edit.command);
    assertEquals(reported.length, before + 1, edit.command);
    assertEquals(reported.at(-1)?.blocks, ["t"], edit.command);
    assertEquals(reported.at(-1)?.blockCount, 1, edit.command);
  }
});

Deno.test("table activity: an undo of a cell edit names the table, too", async () => {
  const { actor, reported, run, agent, clock } = await setup();
  await run([call("board.table.add", { id: "t", x: 0, y: 0 })]);
  const first = actor.board.block("t")?.table?.rows[0]?.id ?? "";
  await run([
    call("board.table.cells.set", { id: "t", cells: [{ row: first, column: "Name", value: "x" }] }),
  ]);
  const undone = agent.history(BOARD, "undo");
  await settle();
  clock.advance(BATCH_MS);
  await settle();
  await undone;
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(reported.at(-1)?.note, "undo");
  assertEquals(reported.at(-1)?.blocks, ["t"]);
});

Deno.test("table activity: a change naming a table twice names it once, beside the other blocks", async () => {
  const { reported, run } = await setup();
  await run([call("board.table.add", { id: "t", x: 0, y: 0 })]);
  const reply = await run([
    call("board.table.row.add", { id: "t", cells: [{ column: "Name", value: "A" }] }),
    call("board.table.row.add", { id: "t", cells: [{ column: "Name", value: "B" }] }),
    call("board.block.add", {
      block: { id: "n", kind: "note", x: 900, y: 0, w: 320, h: 120, text: "" },
    }),
  ]);
  assert(reply.type === "done");
  assertEquals([...(reported.at(-1)?.blocks ?? [])].sort(), ["n", "t"]);
});

Deno.test("table activity: hostile: a refused edit, and an edit of a block that is no table, report nothing", async () => {
  const { reported, run } = await setup();
  await run([call("board.table.add", { id: "t", x: 0, y: 0 })]);
  await run([
    call("board.block.add", {
      block: { id: "n", kind: "note", x: 900, y: 0, w: 320, h: 120, text: "" },
    }),
  ]);
  const before = reported.length;
  const notATable = await run([
    call("board.table.row.add", { id: "n", cells: [{ column: "Name", value: "A" }] }),
  ]);
  const badCell = await run([
    call("board.table.cells.set", {
      id: "t",
      cells: [{ row: "__proto__", column: "constructor", value: "x" }],
    }),
  ]);
  assert(notATable.type === "refused" && badCell.type === "refused");
  assertEquals(reported.length, before);
});
