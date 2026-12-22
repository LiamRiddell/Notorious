/**
 * @module
 * Scale to original size through the board actor (#78): `board.block.original_size` sets blocks
 * back to their kind's original size about their middle, many as one change and one undo step;
 * a block already that size is left as it is; a frame or a text block is left out, and refused by
 * name when nothing named has one; a block locked in place refuses it; hostile ids are refused.
 */
import "#sticky-kind";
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

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, a sticky s at twice its size, a note
 * n, a frame f and a text block t.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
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
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add({ id: "s", kind: "sticky", x: 0, y: 0, w: 440, h: 400 }),
    add({ id: "n", kind: "note", x: 600, y: 0, w: 500, h: 300 }),
    add({ id: "f", kind: "frame", x: 0, y: 1000, w: 720, h: 460 }),
    add({ id: "t", kind: "textBlock", x: 0, y: 2000, w: 180, h: 42, text: "Words" }),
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
 * A call that sets blocks back to their original size.
 */
function original(ids: readonly string[]): CommandCall {
  return { command: "board.block.original_size", input: { ids } };
}

/**
 * Block `id`'s place and size as the board reads them.
 */
function box(board: Board | undefined, id: string): number[] {
  const block = board?.block(id);
  return [block?.x ?? NaN, block?.y ?? NaN, block?.w ?? NaN, block?.h ?? NaN];
}

Deno.test("original size: a sticky and a note go back about their middle in one change and one undo", async () => {
  const { actor, person, send } = await setup();
  const done = await send(person.run(BOARD, [original(["s", "n"])]));
  assert(done.type === "done");
  assertEquals(box(actor.board, "s"), [120, 100, 200, 200]);
  assertEquals(box(actor.board, "n"), [690, 60, 320, 180]);
  await send(person.history(BOARD, "undo"));
  assertEquals(box(actor.board, "s"), [0, 0, 440, 400]);
  assertEquals(box(actor.board, "n"), [600, 0, 500, 300]);
  // Already there: nothing changes and nothing is recorded.
  await send(person.history(BOARD, "redo"));
  const again = await send(person.run(BOARD, [original(["s"])]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
});

Deno.test("original size: a frame is left out beside others, and refused by name alone", async () => {
  const { actor, person, send } = await setup();
  const mixed = await send(person.run(BOARD, [original(["f", "s"])]));
  assert(mixed.type === "done");
  assertEquals(box(actor.board, "f"), [0, 1000, 720, 460], "the frame keeps its size");
  assertEquals(box(actor.board, "s")[2], 200);
  for (const ids of [["f"], ["t"], ["f", "t"]]) {
    const refused = await send(person.run(BOARD, [original(ids)]));
    assert(refused.type === "refused", JSON.stringify(ids));
    assertEquals(refused.code, "bad_block");
    assert(refused.message.includes("has no original size"), refused.message);
  }
});

Deno.test("original size: 500 stickies in one change, and a 1 unit sticky grows to its size", async () => {
  const { actor, person, send, clock } = await setup();
  const adds = Array.from(
    { length: 500 },
    (_, index) => add({ id: `k${index}`, kind: "sticky", x: index * 10, y: 5000, w: 80, h: 80 }),
  );
  await send(person.run(BOARD, adds));
  clock.advance(EDITING_IDLE_MS + 1);
  const ids = adds.map((_, index) => `k${index}`);
  const done = await send(person.run(BOARD, [original(ids)]));
  assert(done.type === "done");
  assert(ids.every((id) => box(actor.board, id)[2] === 200));
  await send(person.run(BOARD, [add({ id: "tiny", kind: "sticky", x: 0, y: 0, w: 1, h: 1 })]));
  await send(person.run(BOARD, [original(["tiny"])]));
  assertEquals(box(actor.board, "tiny"), [-99, -99, 200, 200], "its middle kept, to the unit");
});

Deno.test("original size: a block locked in place refuses it, naming who locked it", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["s"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const refused = await send(agent.run(BOARD, [original(["s", "n"])]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assert(refused.message.includes("Sam"), refused.message);
  assertEquals(box(actor.board, "n"), [600, 0, 500, 300], "nothing changed");
});

Deno.test("hostile: missing, repeated or prototype ids are refused, leaving the board as it was", async () => {
  const { actor, agent, send } = await setup();
  for (const ids of [["gone"], [], ["s", "s"], ["__proto__"], ["constructor", "s"]]) {
    const refused = await send(agent.run(BOARD, [original(ids)]));
    assert(refused.type === "refused", JSON.stringify(ids));
  }
  assertEquals(box(actor.board, "s"), [0, 0, 440, 400]);
  assertEquals(Object.hasOwn(Object.prototype, "w"), false);
});
