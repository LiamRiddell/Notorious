/**
 * @module
 * Connector waypoints through the board actor (#102, ADR-0198): `board.connector.waypoints.set`
 * replaces the points whole, as one change with one undo step; an undo leaves points someone else
 * set since; reversing a line reverses its points; a removed block's connector comes back with
 * them; `board.connector.add` takes them; and a value the board cannot take (65 points, a point
 * that is no number or lies off the board, a connector that is gone) is refused by name with
 * nothing half written, 64 points being accepted.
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
 * A server with one board, a person and an agent subscribed, three stickies a, b and c, and two
 * connectors: ab from a's right side to b's left side, and bc.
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
    { command: "board.connector.add", input: { id: "bc", from: "b", to: "c" } },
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
 * The call that sets the waypoints of ab.
 */
function bend(points: unknown, id = "ab"): CommandCall {
  return { command: "board.connector.waypoints.set", input: { id, points } };
}

/**
 * A connector's waypoints on a board, `[]` for none.
 */
function pointsOf(board: Board | undefined, id = "ab"): readonly { x: number; y: number }[] {
  return board?.connector(id)?.waypoints ?? [];
}

const ONE = [{ x: 300, y: -80 }];
const TWO = [{ x: 300, y: -80 }, { x: 320, y: 140 }];

Deno.test("waypoints command: set whole, replaced, cleared, one undo each, every replica agrees", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [bend(TWO)]));
  assertEquals(done.type, "done");
  assertEquals(pointsOf(actor.board), TWO);
  await send(person.run(BOARD, [bend(ONE)]));
  assertEquals(pointsOf(actor.board), ONE);
  await send(person.run(BOARD, [bend([])]));
  assertEquals(pointsOf(actor.board), []);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(pointsOf(agent.replica(BOARD)), [], "every replica agrees");
  await send(person.history(BOARD, "undo"));
  assertEquals(pointsOf(actor.board), ONE);
  await send(person.history(BOARD, "undo"));
  assertEquals(pointsOf(actor.board), TWO);
  await send(person.history(BOARD, "undo"));
  assertEquals(pointsOf(actor.board), []);
  assertEquals(actor.board.connector("ab")?.waypoints, undefined, "no field once none are left");
});

Deno.test("waypoints command: an undo leaves points someone else set since", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [bend(ONE)]));
  await send(agent.run(BOARD, [bend(TWO)]));
  await send(person.history(BOARD, "undo"));
  assertEquals(pointsOf(actor.board), TWO);
});

Deno.test("waypoints command: reversing a line reverses its points, and its undo puts them back", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [bend(TWO)]));
  await send(person.run(BOARD, [{ command: "board.connector.reverse", input: { ids: ["ab"] } }]));
  assertEquals(pointsOf(actor.board), [...TWO].reverse());
  assertEquals(actor.board.connector("ab")?.from, "b");
  await send(person.history(BOARD, "undo"));
  assertEquals(pointsOf(actor.board), TWO);
});

Deno.test("waypoints command: a removed block's connector comes back with its points", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [bend(TWO)]));
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "b" } }]));
  assertEquals(actor.board.hasConnector("ab"), false);
  await send(person.history(BOARD, "undo"));
  assertEquals(pointsOf(actor.board), TWO);
});

Deno.test("waypoints command: board.connector.add takes waypoints, and a reconnect keeps them", async () => {
  const { actor, person, send } = await setup();
  const done = await send(person.run(BOARD, [{
    command: "board.connector.add",
    input: { id: "ca", from: "c", to: "a", waypoints: TWO },
  }]));
  assertEquals(done.type, "done");
  assertEquals(pointsOf(actor.board, "ca"), TWO);
  await send(person.run(BOARD, [{
    command: "board.connector.reconnect",
    input: { id: "ca", end: "to", block: "b" },
  }]));
  assertEquals(pointsOf(actor.board, "ca"), TWO);
});

Deno.test("waypoints command: two writers bending one line at once settle on one list on every replica", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const first = person.run(BOARD, [bend(ONE)]);
  const second = agent.run(BOARD, [bend(TWO)]);
  await send(first);
  await send(second);
  clock.advance(BATCH_MS);
  await settle();
  const settled = pointsOf(actor.board);
  assert(settled !== undefined);
  assertEquals(pointsOf(person.replica(BOARD)), settled);
  assertEquals(pointsOf(agent.replica(BOARD)), settled);
});

Deno.test("hostile: 64 waypoints are accepted and 65 refused, nothing half written", async () => {
  const { actor, agent, send } = await setup();
  const line = (count: number) => Array.from({ length: count }, (_, at) => ({ x: at, y: at * 2 }));
  const full = await send(agent.run(BOARD, [bend(line(64))]));
  assertEquals(full.type, "done");
  assertEquals(pointsOf(actor.board).length, 64);
  const over = await send(agent.run(BOARD, [bend(ONE), bend(line(65))]));
  assert(over.type === "refused");
  assertEquals(over.code, "invalid");
  assertEquals(pointsOf(actor.board).length, 64, "the first edit did not stay");
});

Deno.test("hostile: a point that is no board point is refused by name, a missing connector as missing", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [bend(ONE)]));
  const refused = async (call: CommandCall, code: string, why: string) => {
    const answer = await send(agent.run(BOARD, [bend(TWO), call]));
    assert(answer.type === "refused", why);
    assertEquals(answer.code, code, why);
  };
  await refused(bend(ONE, "nope"), "missing", "no such connector");
  await refused(bend([{ x: "1", y: 2 }]), "invalid", "a string coordinate");
  await refused(bend([{ x: 1 }]), "invalid", "a missing coordinate");
  await refused(bend([{ x: 1e12, y: 0 }]), "invalid", "off the board");
  await refused(bend([{ x: -1e12, y: 0 }]), "invalid", "off the board, negative");
  await refused(bend([{ x: Number.NaN, y: 0 }]), "invalid", "NaN");
  await refused(bend([{ x: Infinity, y: 0 }]), "invalid", "Infinity");
  await refused(bend("points"), "invalid", "not a list");
  await refused(bend({ length: 1, 0: { x: 1, y: 1 } }), "invalid", "an object posing as a list");
  await refused(bend([null]), "invalid", "a null point");
  for (const word of PROTOTYPE_WORDS) {
    await refused(bend([{ x: 1, y: 1, [word]: 1 }]), "invalid", `a point carrying ${word}`);
    await refused(bend(word), "invalid", `points named ${word}`);
  }
  assertEquals(pointsOf(actor.board), ONE, "unchanged");
});

Deno.test("waypoints command: points at the edge of the board and minus zero are kept as written", async () => {
  const { actor, person, send } = await setup();
  const edge = [{ x: 1e9, y: -1e9 }, { x: -0, y: 0 }];
  await send(person.run(BOARD, [bend(edge)]));
  assertEquals(pointsOf(actor.board), [{ x: 1e9, y: -1e9 }, { x: 0, y: 0 }]);
  assertEquals(
    Object.is(pointsOf(actor.board)[1]?.x, 0),
    true,
    "minus zero is zero",
  );
});
