/**
 * @module
 * Laying blocks out as a flow through the board actor (#551): one change that reaches the other
 * client and that one undo takes back; a person moving a block while an agent lays it out ends
 * with both replicas alike; a block held by someone else or locked in place refuses the whole
 * layout, naming who; laid out already, nothing is sent; a group moves as one unit with its
 * members and still fits them after; and spread by forces (#552), one change both replicas
 * agree on and one undo takes back. A radial tree and a circle (#1265) the same, a direction
 * refused; and a grid and a packing (#1266) alike, columns taken by a grid alone.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board, RANK_GAP } from "@notorious/model";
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
 * A server with one board, a person and an agent subscribed, three stickies a, b and c in a
 * column, and connectors from a to b and from a to c.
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
    connect("ab", "a", "b"),
    connect("ac", "a", "c"),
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
 * A call that connects two blocks.
 */
function connect(id: string, from: string, to: string): CommandCall {
  return { command: "board.connector.add", input: { id, from, to } };
}

/**
 * The call that lays a, b and c out as a flow to the right.
 */
const LAYOUT: CommandCall = {
  command: "board.block.layout",
  input: { ids: ["a", "b", "c"] },
};

/**
 * Where a, b and c are on a board.
 */
function placesOf(board: Board | undefined): unknown[] {
  return ["a", "b", "c"].map((id) => [board?.block(id)?.x, board?.block(id)?.y]);
}

/**
 * Where the layout puts a, b and c: a level with the middle of b and c, a column along.
 */
const LAID = [[10, 120], [10 + 220 + RANK_GAP, 0], [10 + 220 + RANK_GAP, 240]];

Deno.test("flow layout: one change lays them out, reaches the agent, and one undo takes it back", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = placesOf(actor.board);
  const done = await send(person.run(BOARD, [LAYOUT]));
  assert(done.type === "done");
  assertEquals(placesOf(actor.board), LAID);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(placesOf(agent.replica(BOARD)), LAID);
  await send(person.history(BOARD, "undo"));
  assertEquals(placesOf(actor.board), before);
  await send(person.history(BOARD, "redo"));
  // Laid out already: nothing is sent.
  const again = await send(person.run(BOARD, [LAYOUT]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
});

Deno.test("flow layout: an agent's layout and a person's move meet, and both replicas agree", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(
    agent.run(BOARD, [{
      command: "board.block.layout",
      input: { ids: ["a", "b", "c"], direction: "down" },
    }]),
  );
  clock.advance(EDITING_IDLE_MS + 1);
  await send(
    person.run(BOARD, [{ command: "board.block.move", input: { id: "b", x: 2000, y: 2000 } }]),
  );
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(placesOf(person.replica(BOARD)), placesOf(actor.board));
  assertEquals(placesOf(agent.replica(BOARD)), placesOf(actor.board));
  assertEquals(actor.board.block("b")?.x, 2000);
  // The agent's undo takes back its own layout and keeps the person's move.
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.history(BOARD, "undo"));
  assertEquals(actor.board.block("b")?.x, 2000);
  assertEquals(actor.board.block("a")?.x, 10);
});

Deno.test("flow layout: a block held by someone else or locked in place refuses it whole", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = placesOf(actor.board);
  await send(person.lock(BOARD, ["b"]));
  const held = await send(agent.run(BOARD, [LAYOUT]));
  assert(held.type === "refused");
  assert(held.message.includes("Sam"), held.message);
  assertEquals(placesOf(actor.board), before);
  await send(person.unlock(BOARD, ["b"]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["c"] } }]));
  const locked = await send(agent.run(BOARD, [LAYOUT]));
  assert(locked.type === "refused");
  assertEquals(locked.code, "locked");
  assertEquals(placesOf(actor.board), before);
});

Deno.test("flow layout: a group is one unit, moved with its members and still fitted to them", async () => {
  const { actor, person, send, clock } = await setup();
  await send(person.run(BOARD, [{
    command: "board.block.group",
    input: { blocks: ["b", "c"], id: "g" },
  }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const group = () => present(actor.board.block("g"), "the group");
  const before = group();
  const offsets = ["b", "c"].map((id) => {
    const member = present(actor.board.block(id), id);
    return [member.x - before.x, member.y - before.y];
  });
  // a feeds b and c, so it feeds the group: the group goes one rank after a.
  const done = await send(person.run(BOARD, [{
    command: "board.block.layout",
    input: { ids: ["a", "g"] },
  }]));
  assert(done.type === "done");
  const after = group();
  assertEquals(after.x, 10 + 220 + RANK_GAP);
  assertEquals([after.w, after.h], [before.w, before.h]);
  assertEquals(
    ["b", "c"].map((id) => {
      const member = present(actor.board.block(id), id);
      return [member.x - after.x, member.y - after.y];
    }),
    offsets,
  );
});

Deno.test("force layout: one change both replicas agree on, and one undo takes it back", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = placesOf(actor.board);
  const done = await send(agent.run(BOARD, [{
    command: "board.block.layout",
    input: { ids: ["a", "b", "c"], engine: "force" },
  }]));
  assert(done.type === "done");
  assert(done.seq !== null);
  const spread = placesOf(actor.board);
  assert(JSON.stringify(spread) !== JSON.stringify(before));
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(placesOf(person.replica(BOARD)), spread);
  assertEquals(placesOf(agent.replica(BOARD)), spread);
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.history(BOARD, "undo"));
  assertEquals(placesOf(actor.board), before);
  // A direction with force is refused by name, and nothing moves.
  const refused = await send(agent.run(BOARD, [{
    command: "board.block.layout",
    input: { ids: ["a", "b", "c"], engine: "force", direction: "down" },
  }]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "invalid");
  assertEquals(placesOf(actor.board), before);
});

Deno.test("tree layout: one change both replicas agree on, one undo, and a lock refuses it whole", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = placesOf(actor.board);
  const tree: CommandCall = {
    command: "board.block.layout",
    input: { ids: ["a", "b", "c"], engine: "tree" },
  };
  const done = await send(agent.run(BOARD, [tree]));
  assert(done.type === "done");
  // Down unless told: a over the middle of b and c, a level under it, 40 apart.
  const laid = [[140, 0], [10, 200 + RANK_GAP], [270, 200 + RANK_GAP]];
  assertEquals(placesOf(actor.board), laid);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(placesOf(person.replica(BOARD)), laid);
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.history(BOARD, "undo"));
  assertEquals(placesOf(actor.board), before);
  // A block locked in place refuses the whole layout, and nothing moves.
  clock.advance(EDITING_IDLE_MS + 1);
  const lock = await send(
    person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["c"] } }]),
  );
  assert(lock.type === "done", JSON.stringify(lock));
  const locked = await send(agent.run(BOARD, [tree]));
  assert(locked.type === "refused");
  assertEquals(locked.code, "locked");
  assertEquals(placesOf(actor.board), before);
});

Deno.test("mind map layout: one change with a in the middle, and a direction is refused", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = placesOf(actor.board);
  const done = await send(person.run(BOARD, [{
    command: "board.block.layout",
    input: { ids: ["a", "b", "c"], engine: "mindMap" },
  }]));
  assert(done.type === "done");
  // b stood higher, so it goes right of a; c goes left; all three level.
  const laid = [[350, 0], [690, 0], [10, 0]];
  assertEquals(placesOf(actor.board), laid);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(placesOf(agent.replica(BOARD)), laid);
  await send(person.history(BOARD, "undo"));
  assertEquals(placesOf(actor.board), before);
  const refused = await send(agent.run(BOARD, [{
    command: "board.block.layout",
    input: { ids: ["a", "b", "c"], engine: "mindMap", direction: "left" },
  }]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "invalid");
  assertEquals(placesOf(actor.board), before);
});

Deno.test("radial and circle layouts: one change both replicas agree on, one undo, no direction", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = placesOf(actor.board);
  for (const engine of ["radial", "circle"]) {
    // The agent lays the three out, the person's replica follows, and one undo takes it back.
    const done = await send(agent.run(BOARD, [{
      command: "board.block.layout",
      input: { ids: ["a", "b", "c"], engine },
    }]));
    assert(done.type === "done", engine);
    const laid = placesOf(actor.board);
    assert(JSON.stringify(laid) !== JSON.stringify(before), engine);
    clock.advance(BATCH_MS);
    await settle();
    assertEquals(placesOf(person.replica(BOARD)), laid, engine);
    clock.advance(EDITING_IDLE_MS + 1);
    await send(agent.history(BOARD, "undo"));
    assertEquals(placesOf(actor.board), before, engine);
    clock.advance(EDITING_IDLE_MS + 1);
    const refused = await send(person.run(BOARD, [{
      command: "board.block.layout",
      input: { ids: ["a", "b", "c"], engine, direction: "down" },
    }]));
    assert(refused.type === "refused", engine);
    assertEquals(refused.code, "invalid", engine);
    assertEquals(placesOf(actor.board), before, engine);
  }
});

Deno.test("grid and pack layouts: one change both replicas agree on, one undo, columns for a grid only", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = placesOf(actor.board);
  const run = (input: Record<string, unknown>) =>
    send(
      agent.run(BOARD, [{
        command: "board.block.layout",
        input: { ids: ["a", "b", "c"], ...input },
      }]),
    );
  // Three blocks 220 by 200, 40 apart: two across and one under, from a's corner.
  const square = [[10, 0], [270, 0], [10, 240]];
  for (const engine of ["grid", "pack"]) {
    const done = await run({ engine });
    assert(done.type === "done", engine);
    assertEquals(placesOf(actor.board), square, engine);
    clock.advance(BATCH_MS);
    await settle();
    assertEquals(placesOf(person.replica(BOARD)), square, engine);
    clock.advance(EDITING_IDLE_MS + 1);
    await send(agent.history(BOARD, "undo"));
    assertEquals(placesOf(actor.board), before, engine);
    clock.advance(EDITING_IDLE_MS + 1);
  }
  const row = await run({ engine: "grid", columns: 3 });
  assert(row.type === "done");
  assertEquals(placesOf(actor.board), [[10, 0], [270, 0], [530, 0]]);
  await send(agent.history(BOARD, "undo"));
  clock.advance(EDITING_IDLE_MS + 1);
  for (const input of [{ engine: "pack", columns: 2 }, { engine: "grid", direction: "down" }]) {
    const refused = await run(input);
    assert(refused.type === "refused", JSON.stringify(input));
    assertEquals(refused.code, "invalid");
    assertEquals(placesOf(actor.board), before);
  }
});
