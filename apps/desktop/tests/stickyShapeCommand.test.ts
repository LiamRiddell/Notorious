/**
 * @module
 * A sticky's shape and size through the board actor (#116, #43, ADR-0116): `board.sticky.shape`
 * makes stickies square or rectangular about their middle, many as one change and one undo step,
 * their height and text kept; `board.sticky.size` sets them to S, M or L of their shape the same
 * way, a fixed type size scaled with them, other kinds left out; a sticky already that shape or
 * size is left as it is; hostile ids, shapes and sizes are refused; a sticky locked in place or
 * held by someone else refuses it.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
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
 * A server with one board, a person and an agent subscribed, two square stickies a and b, and a
 * frame f.
 */
async function setup() {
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
    add({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Plan" }),
    add({ id: "b", kind: "sticky", x: 400, y: 0, w: 300, h: 300 }),
    add({ id: "f", kind: "frame", x: 0, y: 1000, w: 720, h: 460 }),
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
 * A call that sets stickies' shape.
 */
function shape(ids: readonly unknown[], to: unknown): CommandCall {
  return { command: "board.sticky.shape", input: { ids, shape: to } };
}

/**
 * Block `id`'s place, size and stored shape as the board reads them.
 */
function box(board: Board | undefined, id: string): unknown[] {
  const block = board?.block(id);
  return [block?.x, block?.y, block?.w, block?.h, block?.style.stickyShape];
}

Deno.test("sticky shape: rectangles about their middle, one change and one undo", async () => {
  const { actor, person, send } = await setup();
  const done = await send(person.run(BOARD, [shape(["a", "b"], "rectangle")]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(box(actor.board, "a"), [-50, 0, 300, 200, "rectangle"]);
  assertEquals(box(actor.board, "b"), [325, 0, 450, 300, "rectangle"]);
  assertEquals(actor.board?.block("a")?.text, "Plan", "its text kept");
  await send(person.history(BOARD, "undo"));
  assertEquals(box(actor.board, "a"), [0, 0, 200, 200, undefined]);
  assertEquals(box(actor.board, "b"), [400, 0, 300, 300, undefined]);
  // Back to square from a rectangle.
  await send(person.history(BOARD, "redo"));
  await send(person.run(BOARD, [shape(["a"], "square")]));
  assertEquals(box(actor.board, "a"), [0, 0, 200, 200, "square"]);
});

Deno.test("sticky shape: a sticky already that shape and width changes nothing", async () => {
  const { person, send } = await setup();
  await send(person.run(BOARD, [shape(["a"], "square")]));
  const again = await send(person.run(BOARD, [shape(["a"], "square")]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
});

Deno.test("sticky shape: a frame, a missing block and hostile input are refused by name", async () => {
  const { actor, agent, send } = await setup();
  const frame = await send(agent.run(BOARD, [shape(["a", "f"], "rectangle")]));
  assert(frame.type === "refused");
  assertEquals(frame.code, "bad_block");
  assert(frame.message.includes("not a sticky"), frame.message);
  assertEquals(box(actor.board, "a"), [0, 0, 200, 200, undefined], "refused whole");
  // A block that is not there.
  const missing = await send(agent.run(BOARD, [shape(["gone"], "square")]));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  // Shapes in the wrong case or of another kind, a huge one, bad id lists and prototype names.
  const hostile: [unknown[], unknown][] = [
    [["a"], "Square"],
    [["a"], "circle"],
    [["a"], 1],
    [["a"], "x".repeat(10 * 1024 * 1024)],
    [[], "square"],
    [[1], "square"],
    [["a", "a"], "square"],
    ...PROTOTYPE_WORDS.map((word): [unknown[], unknown] => [[word], "square"]),
    ...PROTOTYPE_WORDS.map((word): [unknown[], unknown] => [["a"], word]),
  ];
  for (const [ids, to] of hostile) {
    const refused = await send(agent.run(BOARD, [shape(ids, to)]));
    assert(
      refused.type === "refused",
      `${JSON.stringify(ids).slice(0, 40)} ${String(to).slice(0, 20)}`,
    );
  }
  assertEquals(box(actor.board, "a"), [0, 0, 200, 200, undefined]);
  assertEquals(Object.hasOwn(Object.prototype, "stickyShape"), false);
});

Deno.test("sticky shape: a sticky locked in place refuses it, naming who locked it", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["a"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const refused = await send(agent.run(BOARD, [shape(["a", "b"], "rectangle")]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assert(refused.message.includes("Sam"), refused.message);
  assertEquals(box(actor.board, "b"), [400, 0, 300, 300, undefined], "refused whole");
});

/**
 * A call that sets stickies' size.
 */
function size(ids: readonly unknown[], to: unknown): CommandCall {
  return { command: "board.sticky.size", input: { ids, size: to } };
}

Deno.test("sticky size: M and L of each sticky's shape about its middle, one undo", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [shape(["b"], "rectangle")]));
  const done = await send(person.run(BOARD, [size(["a", "b"], "L")]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(box(actor.board, "a"), [-100, -100, 400, 400, "square"]);
  assertEquals(box(actor.board, "b"), [250, -50, 600, 400, "rectangle"]);
  await send(person.history(BOARD, "undo"));
  assertEquals(box(actor.board, "a"), [0, 0, 200, 200, undefined]);
  // Already that size: nothing changes.
  await send(person.run(BOARD, [size(["a"], "S")]));
  const again = await send(person.run(BOARD, [size(["a"], "S")]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
});

Deno.test("sticky size: a fixed type size grows with the sticky, Auto stays Auto", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{
    command: "board.block.style",
    input: { ids: ["a"], patch: { fontSize: 24 } },
  }]));
  await send(person.run(BOARD, [size(["a", "b"], "L")]));
  assertEquals(actor.board?.block("a")?.style.fontSize, 48, "twice the height, twice the type");
  assertEquals(actor.board?.block("b")?.style.fontSize, undefined, "Auto stays Auto");
});

Deno.test("sticky size: other kinds are left out, and refused when nothing else is named", async () => {
  const { actor, agent, send } = await setup();
  const mixed = await send(agent.run(BOARD, [size(["f", "a"], "M")]));
  assert(mixed.type === "done");
  assertEquals(box(actor.board, "f").slice(0, 4), [0, 1000, 720, 460], "the frame kept");
  assertEquals(box(actor.board, "a").slice(2, 4), [300, 300]);
  const frame = await send(agent.run(BOARD, [size(["f"], "M")]));
  assert(frame.type === "refused" && frame.code === "bad_block", JSON.stringify(frame));
  // Unknown sizes, hostile ids and prototype names.
  for (
    const [ids, to] of [
      [["a"], "XL"],
      [["a"], "m"],
      [["a"], 2],
      [["constructor"], "S"],
      [["a", "a"], "S"],
      ...PROTOTYPE_WORDS.map((word): [unknown[], unknown] => [["a"], word]),
    ] satisfies [unknown[], unknown][]
  ) {
    const refused = await send(agent.run(BOARD, [size(ids, to)]));
    assert(refused.type === "refused", `${JSON.stringify(ids)} ${String(to)}`);
  }
});

Deno.test("sticky size: 500 stickies in one change", async () => {
  const { actor, person, send, clock } = await setup();
  const adds = Array.from(
    { length: 500 },
    (_, index) => add({ id: `k${index}`, kind: "sticky", x: index * 10, y: 5000, w: 200, h: 200 }),
  );
  await send(person.run(BOARD, adds));
  clock.advance(EDITING_IDLE_MS + 1);
  const ids = adds.map((_, index) => `k${index}`);
  const done = await send(person.run(BOARD, [size(ids, "M")]));
  assert(done.type === "done");
  assert(ids.every((id) => box(actor.board, id)[2] === 300));
});

Deno.test("sticky size: a sticky held by someone else refuses it, naming them", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["a"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const refused = await send(agent.run(BOARD, [size(["a", "b"], "L")]));
  assert(refused.type === "refused");
  assert(refused.message.includes("Sam"), refused.message);
  assertEquals(box(actor.board, "b"), [400, 0, 300, 300, undefined], "refused whole");
});
