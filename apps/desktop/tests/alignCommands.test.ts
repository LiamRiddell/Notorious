/**
 * @module
 * Lining blocks up through the board actor (#89): align, distribute and tidy are each one change
 * that one undo takes back and that reaches the other client; a block someone else holds or one
 * held by someone else refuses the whole change, naming who; a block locked in place stays and the
 * others line up to it (#1737); and nothing moving sends no change.
 */
import "../plugins/modelJoin.ts";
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
 * A server with one board, a person and an agent subscribed, and three stickies a, b and c with
 * their left edges at 10, 50 and 90.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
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
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add({ id: "a", kind: "sticky", x: 10, y: 0, w: 220, h: 200 }),
    add({ id: "b", kind: "sticky", x: 50, y: 300, w: 220, h: 200 }),
    add({ id: "c", kind: "sticky", x: 90, y: 900, w: 220, h: 200 }),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * The left edges of a, b and c on a board.
 */
function lefts(board: Board | undefined): unknown[] {
  return ["a", "b", "c"].map((id) => board?.block(id)?.x);
}

Deno.test("align: one change lines them up, reaches the agent, and one undo takes it back", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [{
    command: "board.block.align",
    input: { ids: ["a", "b", "c"], edge: "left" },
  }]));
  assert(done.type === "done");
  assertEquals(lefts(actor.board), [10, 10, 10]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(lefts(agent.replica(BOARD)), [10, 10, 10]);
  await send(person.history(BOARD, "undo"));
  assertEquals(lefts(actor.board), [10, 50, 90]);
  // Lined up already: nothing is sent.
  await send(person.history(BOARD, "redo"));
  const again = await send(person.run(BOARD, [{
    command: "board.block.align",
    input: { ids: ["a", "b", "c"], edge: "left" },
  }]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
});

Deno.test("distribute and tidy: each one change, one undo", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{
    command: "board.block.distribute",
    input: { ids: ["a", "b", "c"], axis: "vertical" },
  }]));
  // 0 to 1100, three of 200: gaps of 250, so b at 450.
  assertEquals(actor.board.block("b")?.y, 450);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("b")?.y, 300);
  await send(person.run(BOARD, [{
    command: "board.block.tidy",
    input: { ids: ["a", "b", "c"], columns: 3 },
  }]));
  assertEquals(["a", "b", "c"].map((id) => actor.board.block(id)?.y), [0, 0, 0]);
  assertEquals(lefts(actor.board), [10, 254, 498]);
  await send(person.history(BOARD, "undo"));
  assertEquals(lefts(actor.board), [10, 50, 90]);
});

Deno.test("align: a block held by someone else or locked in place refuses it whole, naming who", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.lock(BOARD, ["b"]));
  const held = await send(agent.run(BOARD, [{
    command: "board.block.align",
    input: { ids: ["a", "b", "c"], edge: "left" },
  }]));
  assert(held.type === "refused");
  assert(held.message.includes("Sam"), held.message);
  assertEquals(lefts(actor.board), [10, 50, 90]);
  await send(person.unlock(BOARD, ["b"]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["c"] } }]));
  const locked = await send(agent.run(BOARD, [{
    command: "board.block.align",
    input: { ids: ["a", "b", "c"], edge: "left" },
  }]));
  // Locked in place, c stays and the others line up to it (design specification 4.21, #1737).
  assertEquals(locked.type, "done");
  assertEquals(lefts(actor.board), [90, 90, 90]);
  await send(agent.history(BOARD, "undo"));
  assertEquals(lefts(actor.board), [10, 50, 90], "one undo takes the align back");
});

Deno.test("align: two locked blocks line the others up to the box around the locked ones", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["b", "c"] } }]));
  const right = await send(person.run(BOARD, [{
    command: "board.block.align",
    input: { ids: ["a", "b", "c"], edge: "right" },
  }]));
  assertEquals(right.type, "done");
  // b and c stay where they are; a's right edge goes to c's, the right of the locked ones' box.
  assertEquals(lefts(actor.board), [90, 50, 90]);
  const allLocked = await send(person.run(BOARD, [{
    command: "board.block.align",
    input: { ids: ["b", "c"], edge: "left" },
  }]));
  assertEquals(allLocked.type, "done", "every block locked: nothing moves, nothing refused");
  assertEquals(lefts(actor.board), [90, 50, 90]);
});
