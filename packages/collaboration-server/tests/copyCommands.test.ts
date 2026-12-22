/**
 * @module
 * `board.blocks.copy` and `board.blocks.paste` through the board actor (#224, ADR-0066): a read
 * with `contents` answers a frame's blocks at any depth and the connectors inside; a paste adds
 * a whole fragment as one change under new ids, answers the top-level copies in `created`, is
 * taken back by one undo and made again by one redo, reaches every replica the same, works on
 * another board, and is refused whole (newer, hostile, too large) without changing anything.
 */
import "#sticky-kind";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { expectPrototypeUntouched, present } from "#test-kit";
import {
  Board,
  type BoardFragment,
  FRAGMENT_VERSION,
  NEWER_FRAGMENT_MESSAGE,
} from "@notorious/model";
import { copyAnswer } from "@notorious/commands";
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
const OTHER = "01JB8Q00000000000000000XYZ";

/**
 * A server with two boards and a person and an agent on both; the first holds a frame with a
 * frame inside it holding a sticky, a note in the outer frame, a connector between the sticky
 * and the note, and a note outside joined to the first by another.
 */
async function setup() {
  // Two boards on one server; a person and an agent each say hello and follow both.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const other = server.openBoard(OTHER, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Agent 1"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Sam" ? "person" : "agent", name });
    await settle();
    await hello;
    for (const board of [BOARD, OTHER]) {
      const subscribed = client.subscribe(board);
      await settle();
      await subscribed;
    }
    clients.push(client);
  }
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add({ id: "outer", kind: "frame", x: 0, y: 0, w: 1000, h: 800, title: "Outer" }),
    add({ id: "inner", kind: "frame", x: 40, y: 40, w: 600, h: 400, parent: "outer" }),
    add({ id: "s1", kind: "sticky", x: 80, y: 80, w: 220, h: 200, parent: "inner", text: "Hi" }),
    add({ id: "n1", kind: "note", x: 700, y: 100, w: 220, h: 180, parent: "outer" }),
    add({ id: "away", kind: "note", x: 3000, y: 3000, w: 320, h: 180 }),
    { command: "board.connector.add", input: { id: "c1", from: "s1", to: "n1", label: "x" } },
    { command: "board.connector.add", input: { id: "c2", from: "n1", to: "away" } },
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, other, person, agent, send, clock };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * The call that pastes a fragment.
 */
function paste(fragment: unknown, extra: Record<string, unknown> = {}): CommandCall {
  return { command: "board.blocks.paste", input: { fragment, ...extra } };
}

/**
 * The fragment of `ids` on the first board, as an agent's copy answers it.
 */
async function copied(
  client: CollaborationClient,
  send: <T>(request: Promise<T>) => Promise<T>,
  ids: readonly string[],
): Promise<BoardFragment> {
  const reply = await send(client.read(BOARD, ids, true));
  assert(reply.type === "blocks", reply.type === "refused" ? reply.message : "");
  const answer = copyAnswer(ids, reply);
  assert(answer.ok, answer.ok ? "" : answer.message);
  const fragment = answer.value["fragment"];
  // The answer is plain JSON, as it reaches an agent.
  return JSON.parse(JSON.stringify(fragment));
}

Deno.test("copy: a read with contents answers what frames hold and the connectors inside", async () => {
  const { agent, send } = await setup();
  const reply = await send(agent.read(BOARD, ["outer"], true));
  assert(reply.type === "blocks");
  assertEquals(reply.blocks.map((block) => block.id).sort(), ["inner", "n1", "outer", "s1"]);
  assertEquals(reply.connectors.map((line) => line.id), ["c1"]);
  // Without contents a read of named blocks stays as it was.
  const plain = await send(agent.read(BOARD, ["outer"]));
  assert(plain.type === "blocks");
  assertEquals([plain.blocks.length, plain.connectors.length], [1, 0]);
  const fragment = await copied(agent, send, ["outer"]);
  assertEquals(fragment.origin.board, BOARD);
  // Frames first, outer before inner, then the cards in the order they stack (#187).
  assertEquals(fragment.blocks.map((block) => block.id), ["outer", "inner", "s1", "n1"]);
});

Deno.test("paste: one change under new ids, created named, one undo and one redo", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const fragment = await copied(person, send, ["outer"]);
  const before = actor.board.blocks().size;
  const done = await send(person.run(BOARD, [paste(fragment, { at: { x: 5000, y: 5000 } })]));
  assert(done.type === "done");
  const created = present(done.created, "created");
  assertEquals(created.length, 1, "the outer frame's copy is the one top-level block");
  const copy = present(actor.board.block(present(created[0])));
  assertEquals([copy.x, copy.y, copy.w, copy.h, copy.title], [4500, 4600, 1000, 800, "Outer"]);
  assertEquals(actor.board.blocks().size, before + 4);
  assertEquals(actor.board.connectors().size, 3);
  assertEquals(actor.board.descendantsOf(created).length, 3);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(agent.replica(BOARD)?.blocks().size, before + 4, "the agent sees the copies");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.blocks().size, before);
  assertEquals(actor.board.connectors().size, 2);
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.blocks().size, before + 4);
  assertEquals(actor.board.block(present(created[0]))?.title, "Outer");
});

Deno.test("paste: twice gives distinct ids, onto another board too", async () => {
  const { actor, other, agent, send } = await setup();
  const fragment = await copied(agent, send, ["s1", "n1"]);
  const first = await send(agent.run(BOARD, [paste(fragment)]));
  const second = await send(agent.run(BOARD, [paste(fragment)]));
  assert(first.type === "done" && second.type === "done");
  assertEquals(present(first.created).length, 2);
  assertNotEquals(first.created, second.created);
  // Where it was copied, without `at`: on top of the originals, joining the frames there.
  const [sticky] = present(first.created);
  assertEquals(actor.board.block(present(sticky))?.parent, "inner");
  const elsewhere = await send(agent.run(OTHER, [paste(fragment, { at: { x: 0, y: 0 } })]));
  assert(elsewhere.type === "done");
  assertEquals(other.board.blocks().size, 2);
  assertEquals(other.board.connectors().size, 1);
});

Deno.test("paste: top-level blocks go into the parent asked for, or onto the board", async () => {
  const { actor, person, send } = await setup();
  const fragment = await copied(person, send, ["away"]);
  const into = await send(person.run(BOARD, [paste(fragment, { parent: "outer" })]));
  assert(into.type === "done");
  assertEquals(actor.board.block(present(into.created?.[0]))?.parent, "outer");
  const loose = await send(
    person.run(BOARD, [paste(fragment, { at: { x: 500, y: 500 }, parent: null })]),
  );
  assert(loose.type === "done");
  assertEquals(actor.board.block(present(loose.created?.[0]))?.parent, null);
  // Centered on a point inside the inner frame, a card joins the innermost frame there.
  const captured = await send(person.run(BOARD, [paste(fragment, { at: { x: 300, y: 300 } })]));
  assert(captured.type === "done");
  assertEquals(actor.board.block(present(captured.created?.[0]))?.parent, "inner");
  const notFrame = await send(person.run(BOARD, [paste(fragment, { parent: "s1" })]));
  assertEquals(notFrame.type === "refused" ? notFrame.code : notFrame.type, "invalid");
});

Deno.test("paste: newer, hostile and oversized fragments are refused whole", async () => {
  const { actor, agent, send } = await setup();
  const fragment = await copied(agent, send, ["outer"]);
  const before = actor.board.blocks().size;
  // A later version is refused by name; every hostile shape after it is refused too.
  const newer = await send(
    agent.run(BOARD, [paste({ ...fragment, version: FRAGMENT_VERSION + 1 })]),
  );
  assert(newer.type === "refused");
  assertEquals([newer.code, newer.message], [
    "newer_fragment",
    `command 1: ${NEWER_FRAGMENT_MESSAGE}`,
  ]);
  await expectPrototypeUntouched(async () => {
    const hostile = [
      JSON.parse(`{"__proto__":{"polluted":true}}`),
      { ...fragment, blocks: fragment.blocks.map((block) => ({ ...block, x: Number.NaN })) },
      { ...fragment, blocks: [...fragment.blocks, fragment.blocks[0]] },
      { ...fragment, blocks: fragment.blocks.map((block) => ({ ...block, parent: block.id })) },
      "not a fragment",
    ];
    for (const value of hostile) {
      const reply = await send(agent.run(BOARD, [paste(value)]));
      assertEquals(reply.type, "refused");
    }
  });
  const past = await send(agent.run(BOARD, [paste(fragment, { at: { x: 1e9, y: 0 } })]));
  assertEquals(past.type === "refused" ? past.code : past.type, "invalid");
  assertEquals(actor.board.blocks().size, before, "nothing was written");
});

Deno.test("paste: a frame someone else holds keeps a paste out of it", async () => {
  const { actor, person, agent, send } = await setup();
  const fragment = await copied(person, send, ["away"]);
  await send(agent.lock(BOARD, ["outer"], "held"));
  const refused = await send(person.run(BOARD, [paste(fragment, { parent: "outer" })]));
  assertEquals(refused.type === "refused" ? refused.code : refused.type, "locked");
  // Copying what an agent holds is a read, and allowed.
  const copy = await send(person.read(BOARD, ["outer"], true));
  assertEquals(copy.type, "blocks");
  assertEquals(actor.board.blocks().size, 5);
});
