/**
 * @module
 * Connector ends through the board actor (ADR-0083): `board.connector.add` with anchors and
 * `board.connector.reconnect` are each one change and one undo step; an undo leaves an end
 * someone else moved since where they put it; an end may move onto a block locked in place;
 * a connector or block that is gone is refused as missing, and hostile inputs by schema; two
 * writers moving one end at once leave every replica with one writer's end; and removing a
 * block with an end on it, then undoing, brings the connector back with its anchors.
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
 * A server with one board, a person and an agent subscribed, three stickies a, b and c, and a
 * connector ab from a's right side to b's left side.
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
    add("a", 0),
    add("b", 400),
    add("c", 800),
    {
      command: "board.connector.add",
      input: { id: "ab", from: "a", to: "b", fromAnchor: "right", toAnchor: "left" },
    },
  ]));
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
 * The call that moves one end of ab.
 */
function reconnect(end: string, block: string, anchor?: unknown): CommandCall {
  return {
    command: "board.connector.reconnect",
    input: { id: "ab", end, block, ...(anchor === undefined ? {} : { anchor }) },
  };
}

/**
 * Where ab's `to` end is on a board: its block and its anchor.
 */
function toEnd(board: Board | undefined): unknown[] {
  const connector = board?.connector("ab");
  return connector === undefined ? [] : [connector.to, connector.toAnchor];
}

Deno.test("reconnect command: one change, one undo, and every replica agrees", async () => {
  const { actor, person, agent, send, clock } = await setup();
  assertEquals(toEnd(actor.board), ["b", "left"]);
  assertEquals(actor.board.connector("ab")?.fromAnchor, "right");
  const done = await send(person.run(BOARD, [reconnect("to", "c", { x: 0.5, y: 0 })]));
  assertEquals(done.type, "done");
  assertEquals(toEnd(actor.board), ["c", { x: 0.5, y: 0 }]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(toEnd(agent.replica(BOARD)), ["c", { x: 0.5, y: 0 }]);
  await send(person.history(BOARD, "undo"));
  assertEquals(toEnd(actor.board), ["b", "left"]);
  await send(person.history(BOARD, "redo"));
  assertEquals(toEnd(actor.board), ["c", { x: 0.5, y: 0 }]);
  // Without an anchor the end attaches auto.
  await send(person.run(BOARD, [reconnect("from", "c")]));
  assertEquals(actor.board.connector("ab")?.fromAnchor, "auto");
});

Deno.test("reconnect command: an undo leaves an end someone else moved since", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [reconnect("to", "c", "top")]));
  await send(agent.run(BOARD, [reconnect("to", "a", "bottom")]));
  const undone = await send(person.history(BOARD, "undo"));
  // The agent's end stands: the person's undo has nothing left to set back.
  assert(undone.type === "refused" || undone.type === "done");
  assertEquals(toEnd(actor.board), ["a", "bottom"]);
});

Deno.test("reconnect command: an end may move onto a block locked in place", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["c"] } }]));
  assertEquals((await send(agent.run(BOARD, [reconnect("to", "c", "top")]))).type, "done");
  assertEquals(toEnd(actor.board), ["c", "top"]);
});

Deno.test("reconnect command: removing a block and undoing brings its connector back whole", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "b" } }]));
  assertEquals(actor.board.hasConnector("ab"), false);
  await send(person.history(BOARD, "undo"));
  const back = present(actor.board.connector("ab"), "the connector");
  assertEquals([back.from, back.fromAnchor, back.to, back.toAnchor], ["a", "right", "b", "left"]);
});

Deno.test("hostile: reconnect refuses what is gone as missing and bad input by schema", async () => {
  const { actor, agent, send } = await setup();
  // What is not on the board is missing.
  const gone = await send(agent.run(BOARD, [reconnect("to", "nope", "top")]));
  assert(gone.type === "refused");
  assertEquals(gone.code, "missing");
  const noConnector = await send(agent.run(BOARD, [{
    command: "board.connector.reconnect",
    input: { id: "nope", end: "to", block: "c" },
  }]));
  assert(noConnector.type === "refused");
  assertEquals(noConnector.code, "missing");
  // What no schema takes is invalid, and changes nothing.
  const inputs: unknown[] = [
    { id: "ab", end: "middle", block: "c" },
    { id: "ab", end: "to", block: "c", anchor: "Top" },
    { id: "ab", end: "to", block: "c", anchor: { x: 2, y: 0 } },
    { id: "ab", end: "to", block: "c", anchor: { x: 0.5, y: 0.5, z: 1 } },
    { id: "ab", end: "to", block: "c", extra: true },
    { id: "ab", end: "to" },
    JSON.parse('{"id":"ab","end":"to","block":"c","__proto__":{"anchor":"top"}}'),
    ...PROTOTYPE_WORDS.map((word) => ({ id: "ab", end: "to", block: "c", anchor: word })),
    ...PROTOTYPE_WORDS.map((word) => ({ id: "ab", end: word, block: "c" })),
  ];
  for (const input of inputs) {
    const refused = await send(agent.run(BOARD, [{ command: "board.connector.reconnect", input }]));
    assert(refused.type === "refused", JSON.stringify(input));
    assertEquals(refused.code, "invalid", JSON.stringify(input));
  }
  for (const word of PROTOTYPE_WORDS) {
    const refused = await send(agent.run(BOARD, [reconnect("to", word, "top")]));
    assertEquals(refused.type, "refused", word);
  }
  assertEquals(toEnd(actor.board), ["b", "left"]);
});

Deno.test("reconnect command: two writers moving one end at once leave one writer's end", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const first = person.run(BOARD, [reconnect("to", "c", "top")]);
  const second = agent.run(BOARD, [reconnect("to", "a", "bottom")]);
  await send(first);
  await send(second);
  clock.advance(BATCH_MS);
  await settle();
  const end = toEnd(actor.board);
  assert(["c,top", "a,bottom"].includes(end.join(",")), end.join(","));
  assertEquals(toEnd(person.replica(BOARD)), end);
  assertEquals(toEnd(agent.replica(BOARD)), end);
});
