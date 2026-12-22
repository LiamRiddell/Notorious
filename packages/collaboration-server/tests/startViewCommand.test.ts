/**
 * @module
 * The board's start view through the board actor (#158, ADR-0088): `board.startview.set` and
 * `board.startview.clear` are each one change and one undo step that every replica receives;
 * without a rectangle the start view frames every block, and an empty board refuses; an undo
 * leaves a start view someone else set since; a start view equal to the one set changes
 * nothing; hostile rectangles are refused by schema; and two writers setting one at once leave
 * every replica with one of them.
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
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, and, unless `empty`, two stickies.
 */
async function setup(empty = false) {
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
  if (!empty) {
    await send(person.run(BOARD, [add("a", -100, -50), add("b", 600, 300)]));
    clock.advance(EDITING_IDLE_MS + 1);
  }
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a 200 by 100 sticky at x, y.
 */
function add(id: string, x: number, y: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y, w: 200, h: 100 } },
  };
}

/**
 * The call that sets the start view, to `rect` or, without it, to the blocks' bounds.
 */
function setView(rect?: unknown): CommandCall {
  return { command: "board.startview.set", input: rect === undefined ? {} : { rect } };
}

const CLEAR: CommandCall = { command: "board.startview.clear", input: {} };

Deno.test("start view command: set, clear, one undo step each, and every replica agrees", async () => {
  const { actor, person, agent, send, clock } = await setup();
  assertEquals(actor.board.startView(), null);
  const rect = { x: 10, y: 20, w: 1600, h: 900 };
  assertEquals((await send(person.run(BOARD, [setView(rect)]))).type, "done");
  assertEquals(actor.board.startView(), rect);
  clock.advance(BATCH_MS);
  await settle();
  // The agent's replica received it as an ordinary change.
  assertEquals(agent.replica(BOARD)?.startView(), rect);
  assertEquals((await send(person.run(BOARD, [CLEAR]))).type, "done");
  assertEquals(actor.board.startView(), null);
  // Undo brings back the start view the clear took away, then the none before it.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.startView(), rect);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.startView(), null);
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.startView(), rect);
});

Deno.test("start view command: without a rect it frames every block, an empty board refuses", async () => {
  const { actor, agent, send } = await setup();
  assertEquals((await send(agent.run(BOARD, [setView()]))).type, "done");
  assertEquals(actor.board.startView(), { x: -100, y: -50, w: 900, h: 450 });
  const bare = await setup(true);
  const refused = await bare.send(bare.agent.run(BOARD, [setView()]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "missing");
  assertEquals(bare.actor.board.startView(), null);
});

Deno.test("start view command: the same start view again, or clearing none, changes nothing", async () => {
  const { actor, person, send } = await setup();
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  await send(person.run(BOARD, [setView(rect)]));
  const before = actor.board.document.changeCount();
  const again = await send(person.run(BOARD, [setView(rect)]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
  assertEquals(actor.board.document.changeCount(), before);
  await send(person.run(BOARD, [CLEAR]));
  const twice = await send(person.run(BOARD, [CLEAR]));
  assert(twice.type === "done");
  assertEquals(twice.seq, null);
});

Deno.test("start view command: an undo leaves a start view someone else set since", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [setView({ x: 0, y: 0, w: 100, h: 100 })]));
  const theirs = { x: 50, y: 50, w: 300, h: 200 };
  await send(agent.run(BOARD, [setView(theirs)]));
  const undone = await send(person.history(BOARD, "undo"));
  assert(undone.type === "refused" || undone.type === "done");
  assertEquals(actor.board.startView(), theirs);
});

Deno.test("hostile: the start view refuses rectangles no schema takes, and changes nothing", async () => {
  const { actor, agent, send } = await setup();
  // Sides out of range, corners too far, wrong types, missing or extra fields, not an object.
  const rects: unknown[] = [
    { x: 0, y: 0, w: 0, h: 100 },
    { x: 0, y: 0, w: 100, h: -1 },
    { x: 1e10, y: 0, w: 100, h: 100 },
    { x: 0, y: 0, w: 1e7, h: 100 },
    { x: "0", y: 0, w: 100, h: 100 },
    { x: 0, y: 0, w: 100 },
    { x: 0, y: 0, w: 100, h: 100, z: 1 },
    [0, 0, 100, 100],
    null,
    "<script>alert(1)</script>",
    JSON.parse('{"x":0,"y":0,"w":100,"h":100,"__proto__":{"w":5}}'),
    ...PROTOTYPE_WORDS,
  ];
  for (const rect of rects) {
    const refused = await send(agent.run(BOARD, [setView(rect)]));
    assert(refused.type === "refused", JSON.stringify(rect));
    assertEquals(refused.code, "invalid", JSON.stringify(rect));
  }
  // Clear takes no rectangle.
  const extra = await send(agent.run(BOARD, [{
    command: "board.startview.clear",
    input: { rect: { x: 0, y: 0, w: 1, h: 1 } },
  }]));
  assertEquals(extra.type, "refused");
  assertEquals(actor.board.startView(), null);
  assertEquals(Object.hasOwn(Object.prototype, "w"), false);
});

Deno.test("start view command: two writers setting it at once leave one start view", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const mine = { x: 0, y: 0, w: 100, h: 100 };
  const theirs = { x: 5, y: 5, w: 500, h: 500 };
  const first = person.run(BOARD, [setView(mine)]);
  const second = agent.run(BOARD, [setView(theirs)]);
  await send(first);
  await send(second);
  clock.advance(BATCH_MS);
  await settle();
  const settled = actor.board.startView();
  assert(
    JSON.stringify(settled) === JSON.stringify(mine) ||
      JSON.stringify(settled) === JSON.stringify(theirs),
  );
  assertEquals(person.replica(BOARD)?.startView(), settled);
  assertEquals(agent.replica(BOARD)?.startView(), settled);
});
