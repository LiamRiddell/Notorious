/**
 * @module
 * Frame order through the board actor (#139, ADR-0205): a person moves a frame to the top and an
 * agent reads its key; undo puts it back and redo moves it again; a locked frame still moves in
 * the order; organizing takes the order away. Hostile: a raw order on a note is refused by kind,
 * one on a missing block as missing, and a key that is no stacking key never reaches the board.
 * The order commands are the frames plugin's (`@notorious/plugin-frames`), handed to the server as
 * the app's board worker hands them (ADR-0387); the key a frame stores is the core's.
 */
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A call of command `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * A server with one board, a person and an agent subscribed, frames a, b and c down the page and
 * a note n.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  // A person and an agent, each said hello to and subscribed to the board.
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
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  // Three frames down the page and a note, added by the person as one change.
  const blocks = [
    ...["a", "b", "c"].map((id, at) => ({
      id,
      kind: "frame",
      x: 0,
      y: at * 2_000,
      w: 900,
      h: 900,
    })),
    { id: "n", kind: "note", x: 0, y: 9_000, w: 300, h: 200 },
  ];
  const made = await send(
    person.run(BOARD, blocks.map((block) => call("board.block.add", { block }))),
  );
  assert(made.type === "done", JSON.stringify(made));
  return { actor, person, agent, send };
}

Deno.test("frame order: a person moves a frame to the top, an agent reads it, undo and redo", async () => {
  const { actor, person, agent, send } = await setup();
  const moved = await send(
    person.run(BOARD, [call("board.frame.reorder", { ids: ["c"], frame: "a", place: "before" })]),
  );
  assert(moved.type === "done" && moved.seq !== null, JSON.stringify(moved));
  const key = actor.board?.block("c")?.frameOrder;
  assert(key !== undefined);
  const read = await send(agent.read(BOARD, ["c", "a"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks.map((block) => block.frameOrder), [key, undefined]);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.block("c")?.frameOrder, undefined, "the move undone");
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board?.block("c")?.frameOrder, key, "the move redone");
  const organized = await send(person.run(BOARD, [call("board.frame.organize", {})]));
  assert(organized.type === "done" && organized.seq !== null, JSON.stringify(organized));
  assertEquals(actor.board?.block("c")?.frameOrder, undefined);
});

Deno.test("frame order: a locked frame still moves in the order of frames", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [call("board.block.lock", { ids: ["c"] })]));
  const moved = await send(
    agent.run(BOARD, [call("board.frame.reorder", { ids: ["c"], frame: "a", place: "before" })]),
  );
  assert(moved.type === "done" && moved.seq !== null, JSON.stringify(moved));
  assert(actor.board?.block("c")?.frameOrder !== undefined);
});

Deno.test("frame order: hostile: raw orders on a note, a missing block or a bad key are refused", async () => {
  const { actor, agent, send } = await setup();
  const note = await send(
    agent.command(BOARD, [{ action: "frameOrder", id: "n", frameOrder: "V1" }]),
  );
  assert(note.type === "refused" && note.code === "bad_block", JSON.stringify(note));
  const missing = await send(
    agent.command(BOARD, [{ action: "frameOrder", id: "gone", frameOrder: "V1" }]),
  );
  assert(missing.type === "refused" && missing.code === "missing", JSON.stringify(missing));
  // Parsed from JSON, as a hostile peer would send it: typed by nothing.
  for (const key of ['"' + "V".repeat(10_000) + '"', '"__proto__ "', "1", '""']) {
    const operations = JSON.parse(`[{"action":"frameOrder","id":"a","frameOrder":${key}}]`);
    const refused = await send(agent.command(BOARD, operations));
    assert(refused.type === "refused", JSON.stringify(refused));
  }
  assertEquals(actor.board?.block("a")?.frameOrder, undefined);
  assertEquals(actor.board?.block("n")?.frameOrder, undefined);
});
