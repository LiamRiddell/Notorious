/**
 * @module
 * The next sticky through the board actor (#205): `board.sticky.add_next` adds one empty sticky
 * beside another as one change, named in `created`, the same for a person and an agent; each one
 * is its own undo step, so after a run of them undo takes the last away first; a block that is
 * not a sticky is refused by name, and hostile input changes nothing.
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
 * A server with one board, a person and an agent subscribed, a violet sticky a and a note n.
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
    add({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200, style: { fill: "violet" } }),
    add({ id: "n", kind: "note", x: 0, y: 1000, w: 300, h: 160 }),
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
 * A call that adds the next sticky.
 */
function next(from: unknown, direction: unknown): CommandCall {
  return { command: "board.sticky.add_next", input: { from, direction } };
}

Deno.test("next sticky: one change named in created, its color and size, for anyone", async () => {
  const { actor, person, agent, send } = await setup();
  const mine = await send(person.run(BOARD, [next("a", "right")]));
  assert(mine.type === "done" && mine.seq !== null);
  const made = actor.board?.block(present(mine.created?.[0]));
  assertEquals(
    [made?.kind, made?.x, made?.y, made?.w, made?.h, made?.style.fill, made?.text],
    ["sticky", 220, 0, 200, 200, "violet", ""],
  );
  const theirs = await send(agent.run(BOARD, [next("a", "below")]));
  assert(theirs.type === "done");
  const below = actor.board?.block(present(theirs.created?.[0]));
  assertEquals([below?.x, below?.y], [0, 220]);
});

Deno.test("next sticky: each its own undo step, the last taken away first", async () => {
  const { actor, person, send, clock } = await setup();
  const made: string[] = [];
  let from = "a";
  for (let press = 0; press < 50; press++) {
    const done = await send(person.run(BOARD, [next(from, "right")]));
    assert(done.type === "done");
    from = present(done.created?.[0]);
    made.push(from);
    clock.advance(EDITING_IDLE_MS + 1);
  }
  assertEquals(actor.board?.block(present(made.at(-1)))?.x, 50 * 220);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.block(present(made.at(-1))), undefined, "the last gone");
  assert(actor.board?.block(present(made.at(-2))) !== undefined, "the one before it kept");
});

Deno.test("next sticky: a note, a missing block and hostile input are refused", async () => {
  const { actor, agent, send } = await setup();
  const note = await send(agent.run(BOARD, [next("n", "right")]));
  assert(note.type === "refused");
  assertEquals(note.code, "bad_block");
  assert(note.message.endsWith("Only sticky notes can add a next sticky"), note.message);
  const missing = await send(agent.run(BOARD, [next("gone", "right")]));
  assert(missing.type === "refused" && missing.code === "missing");
  for (
    const [from, direction] of [
      ["a", "up"],
      ["a", 1],
      ["x".repeat(10 * 1024 * 1024), "right"],
      ...PROTOTYPE_WORDS.map((word): [unknown, unknown] => [word, "right"]),
      ...PROTOTYPE_WORDS.map((word): [unknown, unknown] => ["a", word]),
    ] satisfies [unknown, unknown][]
  ) {
    const refused = await send(agent.run(BOARD, [next(from, direction)]));
    assert(refused.type === "refused", `${String(from).slice(0, 20)} ${String(direction)}`);
  }
  assertEquals(actor.board?.blocks().size, 2, "nothing added");
});
