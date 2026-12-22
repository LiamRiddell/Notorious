/**
 * @module
 * A table's cell typed as it happens undoes as one change (#1409): the runs of one edit session
 * (`group`) that only set the same cell merge into one undo entry, and nothing else does, and an
 * undo leaves someone else's cell as they wrote it. The table's commands are the tables plugin's
 * (ADR-0389), so these run on a collaboration server made with the app's composition; the rest of
 * edit groups is the server's own test (`packages/collaboration-server/tests/editGroup.test.ts`).
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import { createRegistry } from "@notorious/commands";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { TABLES_COMMANDS } from "@notorious/plugin-tables/commands";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed to it, and two notes.
 */
async function setup() {
  // One person and one agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry([TABLES_COMMANDS]) });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Agent 1"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Sam" ? "person" : "agent", name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [note("a", "Pack"), note("b", "")]));
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a note with text.
 */
function note(id: string, text: string): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text } },
  };
}

/**
 * A call that sets one cell of table `t`.
 */
function cell(row: string, column: string, value: string): CommandCall {
  return { command: "board.table.cells.set", input: { id: "t", cells: [{ row, column, value }] } };
}

/**
 * Adds table t with a Name column and two rows, Tent and Map.
 */
async function withTable(
  person: CollaborationClient,
  send: <T>(request: Promise<T>) => Promise<T>,
): Promise<void> {
  const added = await send(person.run(BOARD, [{
    command: "board.table.add",
    input: { id: "t", x: 0, y: 0, columns: [{ name: "Name" }], rows: [["Tent"], ["Map"]] },
  }]));
  assertEquals(added.type, "done");
}

Deno.test("edit group: a cell typed as it happens undoes and redoes as one (#1409)", async () => {
  const { actor, person, send, clock } = await setup();
  await withTable(person, send);
  clock.advance(EDITING_IDLE_MS + 1);
  const table = () => present(actor.board.block("t")?.table, "table t");
  const [first] = table().rows;
  const [name] = table().columns;
  const row = present(first, "first row").id;
  const column = present(name, "Name").id;
  for (const typed of ["Ten", "Tent ", "Tent poles"]) {
    assertEquals(
      (await send(person.run(BOARD, [cell(row, column, typed)], null, "c-1"))).type,
      "done",
    );
  }
  assertEquals(table().rows[0]?.cells[column], "Tent poles");
  await send(person.history(BOARD, "undo"));
  assertEquals(table().rows[0]?.cells[column], "Tent");
  // The undo before the edit is the table being added: the edit was exactly one entry.
  assert(actor.board.hasBlock("t"));
  await send(person.history(BOARD, "redo"));
  assertEquals(table().rows[0]?.cells[column], "Tent poles");
});

Deno.test("edit group: hostile: a cell edit merges nothing else, and leaves someone else's cell", async () => {
  const { actor, agent, person, send, clock } = await setup();
  await withTable(person, send);
  clock.advance(EDITING_IDLE_MS + 1);
  const table = () => present(actor.board.block("t")?.table, "table t");
  const [first, second] = table().rows;
  const column = present(table().columns[0], "Name").id;
  const row = present(first, "first row").id;
  const other = present(second, "second row").id;
  // A rename in the same group as a cell, and a row added under it, each start an entry.
  await send(person.run(BOARD, [cell(row, column, "A")], null, "c-2"));
  await send(
    person.run(BOARD, [{ command: "board.table.row.add", input: { id: "t" } }], null, "c-2"),
  );
  await send(person.run(BOARD, [cell(row, column, "AB")], null, "c-2"));
  assertEquals(table().rows.length, 3);
  await send(person.history(BOARD, "undo"));
  assertEquals([table().rows[0]?.cells[column], table().rows.length], ["A", 3]);
  await send(person.history(BOARD, "undo"));
  assertEquals(table().rows.length, 2);
  await send(person.history(BOARD, "undo"));
  assertEquals(table().rows[0]?.cells[column], "Tent");
  // Someone else types in another cell mid-edit: the edit's undo leaves theirs.
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.run(BOARD, [cell(row, column, "Tarp")], null, "c-3"));
  await send(agent.run(BOARD, [cell(other, column, "Atlas")]));
  await send(person.run(BOARD, [cell(row, column, "Tarps")], null, "c-3"));
  await send(person.history(BOARD, "undo"));
  assertEquals([table().rows[0]?.cells[column], table().rows[1]?.cells[column]], [
    "Tent",
    "Atlas",
  ]);
  // Someone else writes the same cell after the edit: the undo leaves their text.
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.run(BOARD, [cell(row, column, "Pole")], null, "c-4"));
  await send(agent.run(BOARD, [cell(row, column, "Their pole")]));
  await send(person.history(BOARD, "undo"));
  assertEquals(table().rows[0]?.cells[column], "Their pole");
});
