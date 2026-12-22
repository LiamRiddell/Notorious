/**
 * @module
 * Drawings through the board actor (#167, ADR-0106): `board.block.add` with points adds one, in
 * one change and one undo step, and it reaches every replica; a drawing removed comes back with
 * its points; a duplicate and a connected copy draw the same line; a drawing without points, or
 * points on another kind, is refused bad_block by name; and hostile points are refused by schema,
 * leaving the board as it was.
 */
import "./strokeStandIn.ts";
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
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";
import { CONNECTORS_REGISTRY } from "#connectors-registry";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A wave of three points.
 */
const WAVE = [0, 10, 0.5, 20, 0, 0.8, 40, 10, 0.5];

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * A drawing d at 100, 100.
 */
function drawing(fields: Record<string, unknown> = {}): CommandCall {
  return add({
    id: "d",
    kind: "stroke",
    x: 100,
    y: 100,
    w: 44,
    h: 14,
    points: WAVE,
    style: { pen: "pen", borderWidth: 4 },
    ...fields,
  });
}

/**
 * A server with one board and a person and an agent subscribed to it.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: CONNECTORS_REGISTRY });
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
  return {
    actor,
    person: present(clients[0], "person"),
    agent: present(clients[1], "agent"),
    send,
    clock,
  };
}

Deno.test("stroke command: a drawing is added in one change, reaches every replica, undoes", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [drawing()]));
  assert(done.type === "done", JSON.stringify(done));
  assertEquals(actor.board.block("d")?.points, WAVE);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(agent.replica(BOARD)?.block("d")?.points, WAVE);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.hasBlock("d"), false);
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.block("d")?.points, WAVE);
});

Deno.test("stroke command: a drawing removed comes back drawn; a copy draws the same line", async () => {
  const { actor, person, send, clock } = await setup();
  await send(person.run(BOARD, [drawing()]));
  // Removed and undone, it comes back with its points.
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "d" } }]));
  assertEquals(actor.board.hasBlock("d"), false);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("d")?.points, WAVE);
  clock.advance(EDITING_IDLE_MS + 1);
  // A duplicate and a connected copy each draw the same line.
  const copied = await send(
    person.run(BOARD, [{ command: "board.block.duplicate", input: { blocks: ["d"] } }]),
  );
  assert(copied.type === "done", JSON.stringify(copied));
  const drawings = [...actor.board.blocks().values()].filter((block) => block.kind === "stroke");
  assertEquals(drawings.length, 2);
  assert(drawings.every((block) => JSON.stringify(block.points) === JSON.stringify(WAVE)));
  const connected = await send(
    person.run(BOARD, [{
      command: "board.block.add_connected",
      input: { id: "d", side: "right" },
    }]),
  );
  assert(connected.type === "done", JSON.stringify(connected));
  const now = [...actor.board.blocks().values()].filter((block) => block.kind === "stroke");
  assertEquals(now.length, 3, "a connected copy of a drawing draws its line too");
});

Deno.test("stroke command: a drawing without points, or points on a note, is refused by name", async () => {
  const { actor, agent, send } = await setup();
  const calls: CommandCall[] = [
    add({ id: "x", kind: "stroke", x: 0, y: 0, w: 40, h: 40 }),
    add({ id: "x", kind: "note", x: 0, y: 0, w: 320, h: 180, points: WAVE }),
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 220, h: 200, points: WAVE }),
  ];
  for (const call of calls) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call));
    assertEquals(refused.code, "bad_block", JSON.stringify(call));
    assert(refused.message.includes("points"), refused.message);
  }
  assertEquals(actor.board.hasBlock("x"), false);
});

Deno.test("hostile: points that are not a drawing's are refused, and nothing is added", async () => {
  const { actor, agent, send } = await setup();
  const hostile: unknown[] = [
    [],
    [1, 2],
    [Number.NaN, 0, 0.5],
    [1e9, 0, 0.5],
    ["1", 2, 0.5],
    new Array(30_003).fill(1),
    "0,0,0.5",
    null,
    { 0: 1 },
  ];
  for (const points of hostile) {
    const refused = await send(agent.run(BOARD, [drawing({ id: "h", points })]));
    assert(refused.type === "refused", Object.prototype.toString.call(points));
    assertEquals(refused.code, "invalid", Object.prototype.toString.call(points));
  }
  assertEquals(actor.board.hasBlock("h"), false);
});
