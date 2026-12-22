/**
 * @module
 * Rotation through the board actor (ADR-0104): `board.block.rotate` turns many blocks as one change
 * and one undo step, stored in (-180, 180]; the turn reaches every replica; a block added turned
 * keeps its angle; a removed turned block comes back turned; a kind that does not turn is refused
 * with bad_block by name, on `add` and on `rotate`; a block locked in place refuses it; and hostile
 * angles are refused by schema, leaving the board as it was.
 * The shape is the shapes plugin's kind (ADR-0368), joined here as the app joins it in every
 * process.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, present } from "#test-kit";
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

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, two shapes a and b, a text block t
 * and a sticky s.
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
    add({ id: "a", kind: "shape", x: 0, y: 0, w: 200, h: 100 }),
    add({ id: "b", kind: "shape", x: 400, y: 0, w: 200, h: 100 }),
    add({ id: "t", kind: "textBlock", x: 0, y: 400, w: 180, h: 42, text: "Turn me" }),
    add({ id: "s", kind: "sticky", x: 800, y: 0, w: 220, h: 200 }),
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
 * A call that turns blocks.
 */
function rotate(ids: readonly string[], rotation: unknown): CommandCall {
  return { command: "board.block.rotate", input: { ids, rotation } };
}

/**
 * The angle each of `ids` reads, 0 for none.
 */
function angles(board: Board | undefined, ids: readonly string[]): number[] {
  return ids.map((id) => board?.block(id)?.rotation ?? 0);
}

Deno.test("rotate command: many blocks in one change, one undo, on every replica", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [rotate(["a", "b", "t"], 30)]));
  assert(done.type === "done");
  assert(done.seq !== null);
  assertEquals(angles(actor.board, ["a", "b", "t"]), [30, 30, 30]);
  // A turn keeps each block's place and size.
  const shape = actor.board.block("a");
  assertEquals([shape?.x, shape?.y, shape?.w, shape?.h], [0, 0, 200, 100]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(angles(agent.replica(BOARD), ["a", "b", "t"]), [30, 30, 30]);
  await send(person.history(BOARD, "undo"));
  assertEquals(angles(actor.board, ["a", "b", "t"]), [0, 0, 0]);
  await send(person.history(BOARD, "redo"));
  assertEquals(angles(actor.board, ["a", "b", "t"]), [30, 30, 30]);
});

Deno.test("rotate command: angles are stored in (-180, 180]; the same angle again changes nothing", async () => {
  const { actor, person, send } = await setup();
  for (
    const [given, stored] of [[540, 180], [-180, 180], [180, 180], [-0, 0], [370, 10], [-190, 170]]
  ) {
    await send(person.run(BOARD, [rotate(["a"], given)]));
    assertEquals(angles(actor.board, ["a"]), [stored], String(given));
  }
  await send(person.run(BOARD, [rotate(["a"], 45)]));
  const again = await send(person.run(BOARD, [rotate(["a"], 405)]));
  assert(again.type === "done");
  assertEquals(again.seq, null, "405 is 45, where it already is");
  // Turning back to 0 stores no key.
  await send(person.run(BOARD, [rotate(["a"], 0)]));
  assertEquals(actor.board.fieldOf("a", "rotation"), null);
});

Deno.test("rotate command: a block added turned keeps it; one removed comes back turned", async () => {
  const { actor, person, send } = await setup();
  await send(
    person.run(BOARD, [add({ id: "c", kind: "shape", x: 0, y: 0, w: 50, h: 50, rotation: -90 })]),
  );
  assertEquals(angles(actor.board, ["c"]), [-90]);
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "c" } }]));
  assertEquals(actor.board.hasBlock("c"), false);
  await send(person.history(BOARD, "undo"));
  assertEquals(angles(actor.board, ["c"]), [-90]);
});

Deno.test("rotate command: a sticky, a note or a frame is refused bad_block by name", async () => {
  const { actor, agent, send } = await setup();
  const calls: CommandCall[] = [
    rotate(["s"], 30),
    rotate(["s"], 0),
    rotate(["a", "s"], 30),
    add({ id: "x", kind: "note", x: 0, y: 0, w: 320, h: 180, rotation: 10 }),
    add({ id: "x", kind: "frame", x: 0, y: 0, w: 720, h: 460, rotation: 10 }),
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 220, h: 200, rotation: 0 }),
  ];
  for (const call of calls) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call));
    assertEquals(refused.code, "bad_block", JSON.stringify(call));
    assert(refused.message.includes("does not turn"), refused.message);
  }
  // A refused command changes nothing, the shape named with the sticky included.
  assertEquals(angles(actor.board, ["a", "s"]), [0, 0]);
  assertEquals(actor.board.hasBlock("x"), false);
});

Deno.test("hostile: angles that are no finite number, too large or not a number are refused", async () => {
  const { actor, agent, send } = await setup();
  for (const rotation of [NaN, Infinity, -Infinity, 1e7, "30", null, { valueOf: 30 }]) {
    const refused = await send(agent.run(BOARD, [rotate(["a"], rotation)]));
    assert(refused.type === "refused", String(rotation));
    assertEquals(refused.code, "invalid", String(rotation));
  }
  const missing = await send(agent.run(BOARD, [rotate(["gone"], 30)]));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  for (const ids of [[], ["a", "a"], ["__proto__"]]) {
    const refused = await send(agent.run(BOARD, [rotate(ids, 30)]));
    assert(refused.type === "refused", JSON.stringify(ids));
  }
  assertEquals(angles(actor.board, ["a"]), [0]);
});

Deno.test("rotate command: a block locked in place refuses a turn, naming who locked it", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["a"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const refused = await send(agent.run(BOARD, [rotate(["a"], 30)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assert(refused.message.includes("Sam"), refused.message);
  assertEquals(angles(actor.board, ["a"]), [0]);
});

Deno.test("rotate command: two thousand blocks turn as one change and one undo takes it back", async () => {
  const { actor, person, send } = await setup();
  const ids: string[] = [];
  // Added in runs of 250, since one run holds a bounded number of calls.
  for (let first = 0; first < 2_000; first += 250) {
    const calls: CommandCall[] = [];
    for (let index = first; index < first + 250; index++) {
      ids.push(`m${index}`);
      calls.push(add({
        id: `m${index}`,
        kind: "shape",
        x: (index % 50) * 120,
        y: Math.floor(index / 50) * 120,
        w: 100,
        h: 100,
      }));
    }
    await send(person.run(BOARD, calls));
  }
  const started = performance.now();
  const done = await send(person.run(BOARD, [rotate(ids, 75)]));
  const took = performance.now() - started;
  assert(done.type === "done", JSON.stringify(done));
  assertEquals(new Set(angles(actor.board, ids)), new Set([75]));
  // Every block keeps its place and size: only the angle changes.
  assertEquals(actor.board.block("m1999")?.x, 49 * 120);
  assertFasterThan(took, 2_000, `two thousand blocks turned in ${took.toFixed(0)} ms`);
  await send(person.history(BOARD, "undo"));
  assertEquals(new Set(angles(actor.board, ids)), new Set([0]), "one undo turns them all back");
});
