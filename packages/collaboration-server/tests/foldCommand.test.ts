/**
 * @module
 * Folds through the board actor (#550, ADR-0139): a person folds a block that leads to another and
 * an agent reads it folded; undo unfolds it and redo folds it again; a block locked in place
 * refuses a fold by name; folding a block no flow leaves is refused as invalid; one run draws a
 * connector and folds the block it leaves, all or none (#4486); a raw fold of a
 * block the board does not hold is refused as missing, and one that is not true or false is
 * refused before it reaches the board. Hostile: a block named like an inherited property folds as
 * any other, and `Object.prototype` is untouched.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, and stickies a, b and constructor,
 * with a leading to b and constructor to a.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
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
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const made = await send(person.run(BOARD, [
    ...["a", "b", "constructor"].map((id) =>
      add({ id, kind: "sticky", x: 0, y: 0, w: 200, h: 200 })
    ),
    call("board.connector.add", { id: "c1", from: "a", to: "b" }),
    call("board.connector.add", { id: "c2", from: "constructor", to: "a" }),
  ]));
  assert(made.type === "done", JSON.stringify(made));
  return { actor, person, agent, send };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * A call of command `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

Deno.test("folds: a person folds a block, an agent reads it folded, undo and redo", async () => {
  const { actor, person, agent, send } = await setup();
  const done = await send(
    person.run(BOARD, [call("board.block.fold", { ids: ["a"], folded: true })]),
  );
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(actor.board?.block("a")?.folded, true);
  const read = await send(agent.read(BOARD, ["a", "b"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks.map((block) => block.folded), [true, undefined]);
  // Folding it again changes nothing.
  const again = await send(
    person.run(BOARD, [call("board.block.fold", { ids: ["a"], folded: true })]),
  );
  assert(again.type === "done" && again.seq === null, JSON.stringify(again));
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.block("a")?.folded, undefined, "the fold undone");
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board?.block("a")?.folded, true, "the fold redone");
});

Deno.test("folds: a locked block and a block no flow leaves refuse a fold, by name", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [call("board.block.lock", { ids: ["a"] })]));
  const locked = await send(
    agent.run(BOARD, [call("board.block.fold", { ids: ["a"], folded: true })]),
  );
  assert(locked.type === "refused" && locked.code === "locked_block", JSON.stringify(locked));
  const nowhere = await send(
    agent.run(BOARD, [call("board.block.fold", { ids: ["b"], folded: true })]),
  );
  assert(nowhere.type === "refused" && nowhere.code === "invalid", JSON.stringify(nowhere));
  assert(nowhere.message.includes("block b leads to no other block"), nowhere.message);
  assertEquals([actor.board?.block("a")?.folded, actor.board?.block("b")?.folded], [
    undefined,
    undefined,
  ]);
});

Deno.test("folds: hostile: raw folds of a missing block, or not true or false, are refused", async () => {
  const { actor, agent, send } = await setup();
  const missing = await send(agent.command(BOARD, [{ action: "fold", id: "gone", folded: true }]));
  assert(missing.type === "refused" && missing.code === "missing", JSON.stringify(missing));
  // Parsed from JSON, as a hostile peer would send it: typed by nothing.
  const operations = JSON.parse('[{"action":"fold","id":"a","folded":"yes"}]');
  const refused = await send(agent.command(BOARD, operations));
  assert(refused.type === "refused", JSON.stringify(refused));
  assertEquals(actor.board?.block("a")?.folded, undefined);
});

Deno.test("folds: hostile: a block named like an inherited property folds as any other", async () => {
  await expectPrototypeUntouched(async () => {
    const { actor, person, send } = await setup();
    const done = await send(
      person.run(BOARD, [call("board.block.fold", { ids: ["constructor"], folded: true })]),
    );
    assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
    assertEquals(actor.board?.block("constructor")?.folded, true);
  });
});

Deno.test("fold command: one run draws a connector and folds the block it leaves, all or none", async () => {
  const { actor, person, agent, send } = await setup();
  const connect = call("board.connector.add", { id: "c3", from: "b", to: "constructor" });
  const fold = call("board.block.fold", { ids: ["b"], folded: true });
  // The fold counts only what is drawn before it.
  const early = await send(person.run(BOARD, [fold, connect]));
  assert(early.type === "refused" && early.code === "invalid", JSON.stringify(early));
  // A lock on the folded block refuses the connector with the fold.
  await send(agent.lock(BOARD, ["b"]));
  const held = await send(person.run(BOARD, [connect, fold]));
  assert(held.type === "refused" && held.code === "locked", JSON.stringify(held));
  assertEquals([...actor.board.connectors().keys()].sort(), ["c1", "c2"]);
  await send(agent.unlock(BOARD, ["b"]));
  const done = await send(person.run(BOARD, [connect, fold]));
  assert(done.type === "done", JSON.stringify(done));
  assertEquals(actor.board.block("b")?.folded, true);
  assertEquals(actor.board.connectors().has("c3"), true);
  // It is one change, so one undo takes both back.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("b")?.folded ?? false, false);
  assertEquals(actor.board.connectors().has("c3"), false);
});
