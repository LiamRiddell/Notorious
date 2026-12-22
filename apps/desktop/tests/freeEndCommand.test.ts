/**
 * @module
 * Free connector ends through the board actor (ADR-0089): `board.connector.add` with a free end
 * and `board.connector.reconnect` with a `point` are each one change and one undo step, an undo
 * of a free end's move puts it back at its point, a removed block's connector comes back with its
 * free end, and hostile points and an end given as both or neither are refused and change
 * nothing.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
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
 * A server with one board, a person and an agent subscribed, stickies a and b, and a connector
 * ab from a's right side to a free end at 900,100.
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
  // Two stickies, and a line from a's right side to a free end.
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const added = await send(person.run(BOARD, [
    add("a", 0),
    add("b", 400),
    {
      command: "board.connector.add",
      input: { id: "ab", from: "a", to: { x: 900, y: 100 }, fromAnchor: "right" },
    },
  ]));
  assertEquals(added.type, "done");
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a sticky at x.
 */
function add(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 0, w: 220, h: 220 } },
  };
}

/**
 * The call that moves ab's `to` end with `input` (a block and anchor, or a point).
 */
function moveTo(input: Record<string, unknown>): CommandCall {
  return { command: "board.connector.reconnect", input: { id: "ab", end: "to", ...input } };
}

/**
 * Where ab's `to` end is on a board: its block or point, and its anchor.
 */
function toEnd(board: Board | undefined): unknown[] {
  const connector = board?.connector("ab");
  return connector === undefined ? [] : [connector.to, connector.toAnchor];
}

Deno.test("free end command: a free end is drawn, moved to a point, and undone, on every replica", async () => {
  const { actor, person, agent, send, clock } = await setup();
  assertEquals(toEnd(actor.board), [{ x: 900, y: 100 }, "auto"]);
  await send(person.run(BOARD, [moveTo({ block: "b", anchor: "left" })]));
  assertEquals(toEnd(actor.board), ["b", "left"]);
  // Moved back off the block, to a point: one change, which one undo takes back to the block.
  const done = await send(person.run(BOARD, [moveTo({ point: { x: -50, y: 300.5 } })]));
  assertEquals(done.type, "done");
  assertEquals(toEnd(actor.board), [{ x: -50, y: 300.5 }, "auto"]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(toEnd(agent.replica(BOARD)), [{ x: -50, y: 300.5 }, "auto"]);
  await send(person.history(BOARD, "undo"));
  assertEquals(toEnd(actor.board), ["b", "left"]);
  // And the move to the block undoes back to the free end's point.
  await send(person.history(BOARD, "undo"));
  assertEquals(toEnd(actor.board), [{ x: 900, y: 100 }, "auto"]);
  await send(person.history(BOARD, "redo"));
  assertEquals(toEnd(actor.board), ["b", "left"]);
});

Deno.test("free end command: a line with both ends free is drawn and undone as one change", async () => {
  const { actor, agent, send } = await setup();
  const line: CommandCall = {
    command: "board.connector.add",
    input: { id: "line", from: { x: 0, y: 500 }, to: { x: 300, y: 500 } },
  };
  assertEquals((await send(agent.run(BOARD, [line]))).type, "done");
  const read = present(actor.board.connector("line"), "the line");
  assertEquals([read.from, read.to], [{ x: 0, y: 500 }, { x: 300, y: 500 }]);
  await send(agent.history(BOARD, "undo"));
  assertEquals(actor.board.hasConnector("line"), false);
});

Deno.test("free end command: removing the block at the other end, then undoing, brings it back", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "a" } }]));
  assertEquals(actor.board.hasConnector("ab"), false);
  await send(person.history(BOARD, "undo"));
  const back = present(actor.board.connector("ab"), "the connector");
  assertEquals([back.from, back.fromAnchor, back.to, back.toAnchor], [
    "a",
    "right",
    { x: 900, y: 100 },
    "auto",
  ]);
});

Deno.test("hostile: a free end that is no point, or an end given both ways, is refused", async () => {
  const { actor, agent, send } = await setup();
  const inputs: unknown[] = [
    { id: "ab", end: "to", point: { x: 2e9, y: 0 } },
    { id: "ab", end: "to", point: { x: "1", y: 0 } },
    { id: "ab", end: "to", point: { x: 1 } },
    { id: "ab", end: "to", point: { x: 1, y: 1, z: 1 } },
    { id: "ab", end: "to", point: [1, 1] },
    { id: "ab", end: "to", block: "b", point: { x: 1, y: 1 } },
    { id: "ab", end: "to", point: { x: 1, y: 1 }, anchor: "top" },
    { id: "ab", end: "to" },
    JSON.parse('{"id":"ab","end":"to","point":{"x":1,"y":1,"__proto__":{"z":1}}}'),
    ...PROTOTYPE_WORDS.map((word) => ({ id: "ab", end: "to", point: word })),
  ];
  for (const input of inputs) {
    const refused = await send(agent.run(BOARD, [{ command: "board.connector.reconnect", input }]));
    assert(refused.type === "refused", JSON.stringify(input));
    assertEquals(refused.code, "invalid", JSON.stringify(input));
  }
  const adds: unknown[] = [
    { id: "x1", from: { x: 5, y: 5 }, to: { x: 5, y: 5 } },
    { id: "x2", from: "a", to: { x: Number.MAX_VALUE, y: 0 } },
    { id: "x3", from: "a", to: { x: 5, y: 5 }, toAnchor: "left" },
    { id: "x4", from: { x: 5 }, to: "a" },
  ];
  for (const input of adds) {
    const refused = await send(agent.run(BOARD, [{ command: "board.connector.add", input }]));
    assert(refused.type === "refused", JSON.stringify(input));
    assertEquals(refused.code, "invalid", JSON.stringify(input));
  }
  // Onto the other end's point would leave no line; the other end here is a block, so a free end
  // anywhere is fine, but two free ends at one point are not.
  await send(agent.run(BOARD, [{
    command: "board.connector.reconnect",
    input: { id: "ab", end: "from", point: { x: 10, y: 10 } },
  }]));
  const onto = await send(agent.run(BOARD, [moveTo({ point: { x: 10, y: 10 } })]));
  assert(onto.type === "refused");
  assertEquals(onto.code, "invalid");
  assertEquals(toEnd(actor.board), [{ x: 900, y: 100 }, "auto"]);
  assertEquals(actor.board.blocks().size, 2);
});
