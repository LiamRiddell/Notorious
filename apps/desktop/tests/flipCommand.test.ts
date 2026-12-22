/**
 * @module
 * Flips through the board actor (#163, ADR-0218): `board.block.flip` mirrors blocks as one change
 * and one undo step on every replica; two shapes at x 0 and 200 swap and flip back; a lone sticky
 * changes nothing and makes no undo step; a mixed selection moves everything and flips only shapes
 * and images; a turned shape's angle goes negative; connectors keep their ends on the mirrored
 * picture; a locked block is left out; a block added flipped keeps it and one removed comes back
 * flipped; a kind that does not flip refuses the flags by name; and hostile input is refused,
 * leaving the board as it was.
 * The shape is the shapes plugin's kind (ADR-0385), joined here as the app joins it in every
 * process.
 */
import "../plugins/modelJoin.ts";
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
 * A server with one board, a person and an agent subscribed, shapes a and b at x 0 and 200, each
 * 100 wide, a sticky s and an image i out of the way, and a connector from a's right side to b's
 * left side.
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
  const picture = { asset: `${"ab".repeat(32)}.png`, width: 40, height: 30 };
  await send(person.run(BOARD, [
    add({ id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100 }),
    add({ id: "b", kind: "shape", x: 200, y: 0, w: 100, h: 100 }),
    add({ id: "s", kind: "sticky", x: 800, y: 0, w: 220, h: 200 }),
    add({ id: "i", kind: "image", x: 0, y: 600, w: 40, h: 30, image: picture }),
    {
      command: "board.connector.add",
      input: { id: "ab", from: "a", to: "b", fromAnchor: "right", toAnchor: "left" },
    },
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  // The person's undo depth, read from a redo refused with nothing to redo.
  const depth = async () => {
    const reply = await send(person.history(BOARD, "redo"));
    return reply.type === "refused" ? reply.history?.undo : undefined;
  };
  return { actor, person, agent, send, clock, depth };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * A call that flips blocks.
 */
function flip(ids: unknown, axis: unknown): CommandCall {
  return { command: "board.block.flip", input: { ids, axis } };
}

/**
 * Each of `ids` as `[x, y, flipX, flipY]`, the flags false when left out.
 */
function placed(board: Board | undefined, ids: readonly string[]): unknown[] {
  return ids.map((id) => {
    const block = board?.block(id);
    return [block?.x, block?.y, block?.flipX === true, block?.flipY === true];
  });
}

Deno.test("flip command: two shapes at 0 and 200 swap and flip, in one change and one undo, on every replica", async () => {
  const { actor, person, agent, send, clock, depth } = await setup();
  const before = await depth();
  const done = await send(person.run(BOARD, [flip(["a", "b"], "horizontal")]));
  assert(done.type === "done");
  assert(done.seq !== null);
  assertEquals(placed(actor.board, ["a", "b"]), [[200, 0, true, false], [0, 0, true, false]]);
  assertEquals(await depth(), (before ?? 0) + 1, "one undo step");
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(placed(agent.replica(BOARD), ["a", "b"]), placed(actor.board, ["a", "b"]));
  assertEquals(agent.replica(BOARD)?.connector("ab"), actor.board.connector("ab"));
  // Flipped again, both are back where they were, not flipped.
  await send(person.run(BOARD, [flip(["a", "b"], "horizontal")]));
  assertEquals(placed(actor.board, ["a", "b"]), [[0, 0, false, false], [200, 0, false, false]]);
  await send(person.history(BOARD, "undo"));
  await send(person.history(BOARD, "undo"));
  assertEquals(placed(actor.board, ["a", "b"]), [[0, 0, false, false], [200, 0, false, false]]);
  await send(person.history(BOARD, "redo"));
  assertEquals(placed(actor.board, ["a", "b"]), [[200, 0, true, false], [0, 0, true, false]]);
});

Deno.test("flip command: the connector's ends keep their sides on the mirrored picture", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [flip(["a", "b"], "horizontal")]));
  const line = actor.board.connector("ab");
  assertEquals([line?.from, line?.fromAnchor, line?.to, line?.toAnchor], [
    "a",
    "left",
    "b",
    "right",
  ]);
  await send(person.history(BOARD, "undo"));
  const back = actor.board.connector("ab");
  assertEquals([back?.fromAnchor, back?.toAnchor], ["right", "left"]);
  // A vertical flip leaves the left and right sides as they are.
  const vertical = await send(person.run(BOARD, [flip(["a", "b"], "vertical")]));
  assert(vertical.type === "done");
  assertEquals(actor.board.connector("ab")?.fromAnchor, "right");
  assertEquals(placed(actor.board, ["a"]), [[0, 0, false, true]]);
});

Deno.test("flip command: a lone sticky changes nothing and makes no undo step", async () => {
  const { actor, person, send, depth } = await setup();
  const before = await depth();
  const done = await send(person.run(BOARD, [flip(["s"], "horizontal")]));
  assert(done.type === "done");
  assertEquals(done.seq, null);
  assertEquals(await depth(), before);
  assertEquals(placed(actor.board, ["s"]), [[800, 0, false, false]]);
  // A lone image stays where it is and flips.
  await send(person.run(BOARD, [flip(["i"], "vertical")]));
  assertEquals(placed(actor.board, ["i"]), [[0, 600, false, true]]);
});

Deno.test("flip command: a mixed selection moves everything and flips only shapes and images", async () => {
  const { actor, person, send } = await setup();
  await send(
    person.run(BOARD, [{ command: "board.block.rotate", input: { ids: ["a"], rotation: 30 } }]),
  );
  await send(person.run(BOARD, [flip(["a", "s"], "vertical")]));
  // The box runs from a's turned top to the sticky's foot; both mirror their places in it.
  const shape = actor.board.block("a");
  const sticky = actor.board.block("s");
  assertEquals([shape?.flipY, shape?.rotation], [true, -30]);
  assertEquals([sticky?.flipX, sticky?.flipY], [undefined, undefined]);
  assertEquals(sticky?.x, 800, "a vertical flip keeps x");
  assert(sticky?.y !== 0, "the sticky moved down the box");
});

Deno.test("flip command: a block locked in place is left out; the rest flip", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["b"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const done = await send(agent.run(BOARD, [flip(["a", "b"], "horizontal")]));
  assert(done.type === "done");
  assertEquals(placed(actor.board, ["a", "b"]), [[0, 0, true, false], [200, 0, false, false]]);
});

Deno.test("flip command: a block added flipped keeps it; one removed comes back flipped", async () => {
  const { actor, person, send } = await setup();
  await send(
    person.run(BOARD, [add({ id: "c", kind: "shape", x: 0, y: 0, w: 50, h: 50, flipX: true })]),
  );
  assertEquals(placed(actor.board, ["c"]), [[0, 0, true, false]]);
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "c" } }]));
  assertEquals(actor.board.hasBlock("c"), false);
  await send(person.history(BOARD, "undo"));
  assertEquals(placed(actor.board, ["c"]), [[0, 0, true, false]]);
});

Deno.test("flip command: a sticky, a note or a text block refuses flip flags bad_block by name", async () => {
  const { actor, agent, send } = await setup();
  const calls: CommandCall[] = [
    add({ id: "x", kind: "note", x: 0, y: 0, w: 320, h: 180, flipX: true }),
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 220, h: 200, flipY: false }),
    add({ id: "x", kind: "textBlock", x: 0, y: 0, w: 180, h: 42, text: "Hi", flipX: true }),
  ];
  for (const call of calls) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call));
    assertEquals(refused.code, "bad_block", JSON.stringify(call));
    assert(refused.message.includes("does not flip"), refused.message);
  }
  assertEquals(actor.board.hasBlock("x"), false);
});

Deno.test("hostile: an unknown axis, ids not on the board, too many or prototype names are refused", async () => {
  const { actor, agent, send } = await setup();
  for (const axis of ["diagonal", "Horizontal", "", null, 1, { horizontal: true }, undefined]) {
    const refused = await send(agent.run(BOARD, [flip(["a", "b"], axis)]));
    assert(refused.type === "refused", String(axis));
    assertEquals(refused.code, "invalid", String(axis));
  }
  const missing = await send(agent.run(BOARD, [flip(["a", "gone"], "horizontal")]));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  const tooMany = Array.from({ length: 10_001 }, (_, at) => `b${at}`);
  for (const ids of [[], ["a", "a"], "a", tooMany, ...PROTOTYPE_WORDS.map((word) => [word])]) {
    const refused = await send(agent.run(BOARD, [flip(ids, "horizontal")]));
    assert(refused.type === "refused", JSON.stringify(ids).slice(0, 40));
  }
  assertEquals(placed(actor.board, ["a", "b"]), [[0, 0, false, false], [200, 0, false, false]]);
  assertEquals(Object.hasOwn(Object.prototype, "flipX"), false);
});

Deno.test("flip command: an undo sets back only the flags nobody changed since", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [flip(["a"], "horizontal")]));
  clock.advance(EDITING_IDLE_MS + 1);
  // The agent flips the same shape the other way; the person's undo leaves that flip.
  await send(agent.run(BOARD, [flip(["a"], "vertical")]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.history(BOARD, "undo"));
  assertEquals(placed(actor.board, ["a"]), [[0, 0, false, true]]);
  // Flipped by the person, then back by the agent: the person's undo has nothing left to undo.
  await send(person.run(BOARD, [flip(["b"], "horizontal")]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.run(BOARD, [flip(["b"], "horizontal")]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.history(BOARD, "undo"));
  assertEquals(placed(actor.board, ["b"]), [[200, 0, false, false]]);
});
