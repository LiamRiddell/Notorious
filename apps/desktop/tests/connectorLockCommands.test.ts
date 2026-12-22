/**
 * @module
 * The stored lock of a connector through the board actor (#1099, ADR-0300): `board.block.lock`,
 * `unlock` and `unlock_all` take a connector's id; a locked line refuses every change to it with
 * `locked_block` naming who locked it, for a person and an agent alike; the block at its end
 * cannot be removed while it is attached; a locked block's lines and a locked line's blocks stay
 * free; an agent cannot unlock a person's lock on a line; the lock is one undo step; and two
 * writers locking at once agree.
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

const BOARD = "01JB8Q00000000000000000KCM";

/**
 * A server with one board, the person Ana and an agent subscribed, and on the board three notes
 * n1, n2 and n3, a line c1 from n1 to n2 and a line c2 from n3 to n1.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  // Ana and the agent each connect, say hello and subscribe, in that order.
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["agent", "Research agent"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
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
  await send(person.run(BOARD, [
    note("n1", 0, 0),
    note("n2", 600, 0),
    note("n3", 0, 600),
    { command: "board.connector.add", input: { id: "c1", from: "n1", to: "n2" } },
    { command: "board.connector.add", input: { id: "c2", from: "n3", to: "n1" } },
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, idle: () => clock.advance(EDITING_IDLE_MS + 1) };
}

/**
 * A call that adds a note.
 */
function note(id: string, x: number, y: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y, w: 300, h: 200 } },
  };
}

/**
 * The call that locks, or unlocks, blocks and lines by id.
 */
function lock(ids: readonly string[], locked = true): CommandCall {
  return { command: locked ? "board.block.lock" : "board.block.unlock", input: { ids } };
}

/**
 * Every command that changes the line c1.
 */
const CHANGES_OF_C1: readonly CommandCall[] = [
  { command: "board.connector.remove", input: { id: "c1" } },
  { command: "board.connector.reconnect", input: { id: "c1", end: "to", block: "n3" } },
  { command: "board.connector.reconnect", input: { id: "c1", end: "to", point: { x: 5, y: 5 } } },
  { command: "board.connector.style", input: { ids: ["c1"], patch: { width: 4 } } },
  { command: "board.connector.label", input: { id: "c1", text: "hello" } },
  { command: "board.connector.waypoints.set", input: { id: "c1", points: [{ x: 300, y: 300 }] } },
  { command: "board.connector.reverse", input: { ids: ["c1"] } },
];

Deno.test("connector lock command: one change and one undo; the line names who locked it", async () => {
  const { actor, person, send } = await setup();
  const done = await send(person.run(BOARD, [lock(["c1"])]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(actor.board.connector("c1")?.locked, true);
  assertEquals(actor.board.connector("c1")?.lockedBy, { kind: "person", name: "Ana" });
  assertEquals(actor.board.connector("c2")?.locked, undefined);
  assertEquals(actor.board.block("n1")?.locked, false);
  // A read lists the lock.
  const read = await send(person.read(BOARD, null));
  assert(read.type === "blocks");
  assertEquals(read.connectors?.find((line) => line.id === "c1")?.locked, true);
  // Undo of a lock unlocks the line; redo locks it again.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.connector("c1")?.locked, undefined);
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.connector("c1")?.locked, true);
});

Deno.test("connector lock command: a locked line refuses every change, for a person and an agent", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [lock(["c1"])]));
  const before = JSON.stringify(actor.board.connector("c1"));
  for (const writer of [agent, person]) {
    for (const call of CHANGES_OF_C1) {
      const refused = await send(writer.run(BOARD, [call]));
      assert(refused.type === "refused", call.command);
      assertEquals(refused.code, "locked_block", call.command);
      assert(refused.message.startsWith("Locked by Ana."), refused.message);
      assert(refused.message.includes("connector c1"), refused.message);
    }
  }
  assertEquals(JSON.stringify(actor.board.connector("c1")), before);
  // A raw edit off the wire is held to the same rule.
  const raw = await send(agent.command(BOARD, [{ action: "reverse", id: "c1" }]));
  assert(raw.type === "refused");
  assertEquals(raw.code, "locked_block");
  // A command that unlocks first may change it, as one change.
  const both = await send(person.run(BOARD, [
    lock(["c1"], false),
    { command: "board.connector.reverse", input: { ids: ["c1"] } },
  ]));
  assertEquals(both.type, "done");
  assertEquals(actor.board.connector("c1")?.from, "n2");
});

Deno.test("connector lock command: the blocks at a locked line's ends and the other lines stay free", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [lock(["c1"])]));
  const moved = await send(agent.run(BOARD, [{
    command: "board.block.move",
    input: { id: "n1", x: 10, y: 10 },
  }]));
  assertEquals(moved.type, "done");
  assertEquals(actor.board.block("n1")?.x, 10);
  const other = await send(agent.run(BOARD, [
    { command: "board.connector.reverse", input: { ids: ["c2"] } },
  ]));
  assertEquals(other.type, "done");
  // A locked block leaves its lines free.
  await send(person.run(BOARD, [lock(["n3"])]));
  const bent = await send(agent.run(BOARD, [
    { command: "board.connector.waypoints.set", input: { id: "c2", points: [{ x: 1, y: 1 }] } },
  ]));
  assertEquals(bent.type, "done");
  const drawn = await send(agent.run(BOARD, [
    { command: "board.connector.add", input: { id: "c3", from: "n2", to: "n1" } },
  ]));
  assertEquals(drawn.type, "done", "a line can be drawn to the ends of a locked line");
});

Deno.test("connector lock command: a block with a locked line attached cannot be removed", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [lock(["c1"])]));
  for (const writer of [agent, person]) {
    for (const id of ["n1", "n2"]) {
      const refused = await send(writer.run(BOARD, [{
        command: "board.block.remove",
        input: { id },
      }]));
      assert(refused.type === "refused", id);
      assertEquals(refused.code, "locked_block");
      assert(refused.message.includes("c1"), refused.message);
    }
  }
  assert(actor.board.hasBlock("n1") && actor.board.hasConnector("c1"));
  // A block with only free lines goes, and its line goes with it.
  const removed = await send(person.run(BOARD, [{
    command: "board.block.remove",
    input: { id: "n3" },
  }]));
  assertEquals(removed.type, "done");
  assertEquals(actor.board.hasConnector("c2"), false);
  // Unlocked, the line's block goes too.
  const both = await send(person.run(BOARD, [
    lock(["c1"], false),
    { command: "board.block.remove", input: { id: "n2" } },
  ]));
  assertEquals(both.type, "done");
  assertEquals(actor.board.hasConnector("c1"), false);
});

Deno.test("connector lock command: an agent cannot unlock a person's lock on a line; people can unlock anything", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [lock(["c1"])]));
  await send(agent.run(BOARD, [lock(["c2"])]));
  idle();
  const refused = await send(agent.run(BOARD, [lock(["c1"], false)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "not_allowed");
  assert(refused.message.includes("Ana"), refused.message);
  assertEquals(actor.board.connector("c1")?.locked, true);
  assertEquals((await send(agent.run(BOARD, [lock(["c2"], false)]))).type, "done");
  assertEquals((await send(person.run(BOARD, [lock(["c1"], false)]))).type, "done");
  assertEquals(actor.board.lockedConnectors(), []);
});

Deno.test("connector lock command: unlock_all unlocks the lines with the blocks; what is already so changes nothing", async () => {
  const { actor, person, send } = await setup();
  const first = await send(person.run(BOARD, [lock(["n1", "c1", "c2"])]));
  assert(first.type === "done" && first.seq !== null);
  const again = await send(person.run(BOARD, [lock(["c1", "c2"])]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
  const all = await send(person.run(BOARD, [{ command: "board.block.unlock_all", input: {} }]));
  assert(all.type === "done" && all.seq !== null);
  assertEquals(actor.board.lockedConnectors(), []);
  assertEquals(actor.board.lockedBlocks(), []);
  // One undo step puts every lock back.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.lockedConnectors(), ["c1", "c2"]);
  assertEquals(actor.board.lockedBlocks(), ["n1"]);
});

Deno.test("connector lock command: ids that name nothing are refused by name, and none is locked", async () => {
  const { actor, person, send } = await setup();
  for (const id of ["nope", "__proto__", "constructor", "../c1"]) {
    const refused = await send(person.run(BOARD, [lock(["c1", id])]));
    assert(refused.type === "refused", id);
  }
  assertEquals(actor.board.lockedConnectors(), []);
});

Deno.test("connector lock command: two writers locking one line at once agree", async () => {
  const { actor, person, agent, send, idle } = await setup();
  idle();
  const [left, right] = await Promise.all([
    send(person.run(BOARD, [lock(["c1"])])),
    send(agent.run(BOARD, [lock(["c1"])])),
  ]);
  assert(left.type === "done" && right.type === "done");
  assertEquals(actor.board.connector("c1")?.locked, true);
  await send(person.read(BOARD, null));
  // Whoever wrote it last is named, and every replica reads the same.
  const owner = actor.board.connector("c1")?.lockedBy;
  assert(owner !== undefined);
  assertEquals(agent.replica(BOARD)?.connector("c1")?.lockedBy, owner);
  assertEquals(person.replica(BOARD)?.connector("c1")?.lockedBy, owner);
});

Deno.test("connector lock command: a line drawn earlier is locked by a later command, never by the one that draws it", async () => {
  const { actor, person, send } = await setup();
  const drawn = await send(person.run(BOARD, [
    { command: "board.connector.add", input: { id: "c9", from: "n2", to: "n3" } },
  ]));
  assertEquals(drawn.type, "done");
  assertEquals((await send(person.run(BOARD, [lock(["c9"])]))).type, "done");
  assertEquals(actor.board.connector("c9")?.locked, true);
  const refused = await send(person.run(BOARD, [
    { command: "board.connector.remove", input: { id: "c9" } },
  ]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  // Locked in the command that draws it, the id names no line yet, so the lock is refused.
  const early = await send(person.run(BOARD, [
    { command: "board.connector.add", input: { id: "c10", from: "n2", to: "n1" } },
    lock(["c10"]),
  ]));
  assert(early.type === "refused");
  assertEquals(actor.board.hasConnector("c10"), false);
});
