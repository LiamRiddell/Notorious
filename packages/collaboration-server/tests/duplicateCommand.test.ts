/**
 * @module
 * `board.block.duplicate` through the board actor (#192): a copy goes right of the original with
 * a 40 unit gap, or left, below or above when the place is taken, or where a direction or an
 * offset says; frames bring their contents at any depth and connectors come when both ends are
 * copied; the copies get new ids, keep every field, are named in `created` and taken back by one
 * undo; a block someone else holds is copied; hostile ids, a block removed meanwhile and a place
 * past the board's edge are refused whole.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, DUPLICATE_GAP } from "@notorious/model";
import type { CommandCall, ConnectorTarget } from "@notorious/protocol";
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
 * A server with one board, a person and an agent on it, and the blocks `calls` add.
 */
async function setup(calls: readonly CommandCall[]) {
  // The person and the agent each say hello and follow the board before the blocks are added.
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
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  if (calls.length > 0) await send(person.run(BOARD, calls));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send };
}

/**
 * A call that adds a block of `kind` at a place, optionally in a frame.
 */
function add(
  id: string,
  kind: string,
  place: { x: number; y: number; w?: number; h?: number },
  parent?: string,
): CommandCall {
  const block = { id, kind, x: place.x, y: place.y, w: place.w ?? 220, h: place.h ?? 200 };
  return {
    command: "board.block.add",
    input: { block: parent === undefined ? block : { ...block, parent } },
  };
}

/**
 * The call that duplicates blocks.
 */
function duplicate(input: Record<string, unknown>): CommandCall {
  return { command: "board.block.duplicate", input };
}

/**
 * The one created block of a done reply, read from the board.
 */
function onlyCopy(board: Board, reply: { type: string; created?: readonly string[] }) {
  assertEquals(reply.type, "done");
  return present(board.block(present(reply.created?.[0], "a copy")), "the copy");
}

Deno.test("duplicate: right of a sticky with a 40 unit gap, the same y and every field", async () => {
  const { actor, person, send } = await setup([add("s1", "sticky", { x: 100, y: 50 })]);
  await send(person.run(BOARD, [
    { command: "board.text.insert", input: { id: "s1", at: 0, text: "Plan" } },
    { command: "board.block.style", input: { ids: ["s1"], patch: { fill: "pink" } } },
  ]));
  const reply = await send(person.run(BOARD, [duplicate({ blocks: ["s1"] })]));
  const copy = onlyCopy(actor.board, reply);
  assertEquals([copy.x, copy.y], [100 + 220 + DUPLICATE_GAP, 50]);
  assertEquals([copy.text, copy.style, copy.kind], ["Plan", { fill: "pink" }, "sticky"]);
  assert(copy.id !== "s1");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.blocks().size, 1, "one undo takes the copy back");
});

Deno.test("duplicate: a taken place sends the copy left, then down, then up, then right anyway", async () => {
  // A sticky at the middle of a ring of blocks, each side taken in the reference whiteboard's order
  // of trying.
  const middle = add("s1", "sticky", { x: 1000, y: 1000 });
  const right = add("r", "note", { x: 1300, y: 1000 });
  const left = add("l", "note", { x: 700, y: 1000 });
  const down = add("d", "note", { x: 1000, y: 1250 });
  const up = add("u", "note", { x: 1000, y: 750 });
  const cases: [CommandCall[], number, number][] = [
    [[middle, right], 1000 - 220 - DUPLICATE_GAP, 1000],
    [[middle, right, left], 1000, 1000 + 200 + DUPLICATE_GAP],
    [[middle, right, left, down], 1000, 1000 - 200 - DUPLICATE_GAP],
    [[middle, right, left, down, up], 1000 + 220 + DUPLICATE_GAP, 1000],
  ];
  for (const [calls, x, y] of cases) {
    const { actor, person, send } = await setup(calls);
    const copy = onlyCopy(
      actor.board,
      await send(person.run(BOARD, [duplicate({ blocks: ["s1"] })])),
    );
    assertEquals([copy.x, copy.y], [x, y], `${calls.length - 1} sides taken`);
  }
});

Deno.test("duplicate: a direction or an offset is taken as asked, by an agent too", async () => {
  const { actor, agent, send } = await setup([
    add("s1", "sticky", { x: 0, y: 0 }),
    add("r", "note", { x: 260, y: 0 }),
  ]);
  const up = onlyCopy(
    actor.board,
    await send(agent.run(BOARD, [duplicate({ blocks: ["s1"], direction: "up" })])),
  );
  assertEquals([up.x, up.y], [0, -200 - DUPLICATE_GAP]);
  const down = onlyCopy(
    actor.board,
    await send(agent.run(BOARD, [duplicate({ blocks: ["s1"], direction: "down" })])),
  );
  assertEquals([down.x, down.y], [0, 200 + DUPLICATE_GAP]);
  // A direction does not search: right is taken by the note, and the copy goes there anyway.
  const right = onlyCopy(
    actor.board,
    await send(agent.run(BOARD, [duplicate({ blocks: ["s1"], direction: "right" })])),
  );
  assertEquals(right.x, 260);
  const moved = onlyCopy(
    actor.board,
    await send(agent.run(BOARD, [duplicate({ blocks: ["s1"], offset: { x: 5, y: 100 } })])),
  );
  assertEquals([moved.x, moved.y], [5, 100]);
  const both = await send(
    agent.run(BOARD, [duplicate({ blocks: ["s1"], direction: "up", offset: { x: 1, y: 1 } })]),
  );
  assertEquals(both.type === "refused" ? both.code : both.type, "invalid");
});

Deno.test("duplicate: two connected stickies bring their connector, a half-selected one stays", async () => {
  const { actor, person, send } = await setup([
    add("a", "sticky", { x: 0, y: 0 }),
    add("b", "sticky", { x: 300, y: 0 }),
    add("c", "sticky", { x: 600, y: 0 }),
    { command: "board.connector.add", input: { id: "ab", from: "a", to: "b", label: "next" } },
    { command: "board.connector.add", input: { id: "bc", from: "b", to: "c" } },
  ]);
  const reply = await send(
    person.run(BOARD, [duplicate({ blocks: ["a", "b"], connectors: ["bc"] })]),
  );
  assert(reply.type === "done");
  const created = present(reply.created);
  assertEquals(created.length, 2);
  const made = (end: ConnectorTarget) => typeof end === "string" && created.includes(end);
  const copied = [...actor.board.connectors().values()].filter((line) => made(line.from));
  assertEquals(copied.map((line) => [line.label, made(line.to)]), [["next", true]]);
  assertEquals(actor.board.connectors().size, 3);
  const unknown = await send(person.run(BOARD, [duplicate({ blocks: ["a"], connectors: ["zz"] })]));
  assertEquals(unknown.type === "refused" ? unknown.code : unknown.type, "missing");
});

Deno.test("duplicate: nested frames come whole, parents kept inside the copy", async () => {
  const { actor, person, send } = await setup([
    add("outer", "frame", { x: 0, y: 0, w: 1000, h: 800 }),
    add("inner", "frame", { x: 40, y: 40, w: 600, h: 400 }, "outer"),
    add("s1", "sticky", { x: 80, y: 80 }, "inner"),
  ]);
  const reply = await send(person.run(BOARD, [duplicate({ blocks: ["outer"] })]));
  const copy = onlyCopy(actor.board, reply);
  assertEquals([copy.x, copy.parent], [1040, null]);
  const held = actor.board.descendantsOf([copy.id]);
  assertEquals(held.length, 2);
  const sticky = present(
    held.map((id) => actor.board.block(id)).find((block) => block?.kind === "sticky"),
  );
  assertEquals([sticky.x, sticky.y], [1120, 80]);
  assert(sticky.parent !== "inner" && held.includes(present(sticky.parent)));
});

Deno.test("duplicate: a sticky in a frame stays in it, beside the original", async () => {
  const { actor, person, send } = await setup([
    add("f", "frame", { x: 0, y: 0, w: 1000, h: 600 }),
    add("s1", "sticky", { x: 100, y: 100 }, "f"),
  ]);
  const copy = onlyCopy(
    actor.board,
    await send(person.run(BOARD, [duplicate({ blocks: ["s1"] })])),
  );
  assertEquals([copy.x, copy.parent], [360, "f"], "the frame around it does not count as taken");
});

Deno.test("duplicate: a block someone else holds is copied, and the copy is free", async () => {
  const { actor, person, agent, send } = await setup([add("s1", "sticky", { x: 0, y: 0 })]);
  assertEquals((await send(agent.lock(BOARD, ["s1"], "held"))).type, "done");
  const copy = onlyCopy(
    actor.board,
    await send(person.run(BOARD, [duplicate({ blocks: ["s1"] })])),
  );
  assertEquals(
    actor.locks().some((lock) => lock.block === copy.id && lock.holder.name !== "Sam"),
    false,
  );
  // The person can move the copy at once.
  const moved = await send(
    person.run(BOARD, [{ command: "board.block.move", input: { id: copy.id, x: 9, y: 9 } }]),
  );
  assertEquals(moved.type, "done");
});

Deno.test("duplicate: hostile ids, a block removed meanwhile and the board's edge are refused", async () => {
  const { actor, person, agent, send } = await setup([
    add("s1", "sticky", { x: 0, y: 0 }),
    add("edge", "sticky", { x: 999_999_900, y: 0 }),
  ]);
  await expectPrototypeUntouched(async () => {
    for (const id of [...PROTOTYPE_WORDS, "аdmin", "a b", "x".repeat(65)]) {
      const reply = await send(person.run(BOARD, [duplicate({ blocks: [id] })]));
      assertEquals(reply.type, "refused", id);
    }
  });
  // The agent removes the sticky before the person's duplicate arrives: refused as missing.
  await send(agent.run(BOARD, [{ command: "board.block.remove", input: { id: "s1" } }]));
  const gone = await send(person.run(BOARD, [duplicate({ blocks: ["s1"] })]));
  assertEquals(gone.type === "refused" ? gone.code : gone.type, "missing");
  // At the edge the search falls back to the left; asked to go right, it is refused.
  const fallback = onlyCopy(
    actor.board,
    await send(person.run(BOARD, [duplicate({ blocks: ["edge"] })])),
  );
  assertEquals(fallback.x, 999_999_900 - 220 - DUPLICATE_GAP);
  const past = await send(person.run(BOARD, [duplicate({ blocks: ["edge"], direction: "right" })]));
  assert(past.type === "refused" && past.code === "invalid" && past.message.includes("1000000000"));
  assertEquals(actor.board.blocks().size, 2);
});

Deno.test("duplicate: 1,000 blocks are one change, each copy beside its original", async () => {
  const calls = Array.from(
    { length: 1_000 },
    (_, index) =>
      add(`s${index}`, "sticky", { x: (index % 40) * 300, y: Math.floor(index / 40) * 300 }),
  );
  const { actor, person, send } = await setup([]);
  for (let start = 0; start < calls.length; start += 500) {
    await send(person.run(BOARD, calls.slice(start, start + 500)));
  }
  const ids = calls.map((_, index) => `s${index}`);
  const reply = await send(person.run(BOARD, [duplicate({ blocks: ids, direction: "down" })]));
  assert(reply.type === "done");
  assertEquals(present(reply.created).length, 1_000);
  assertEquals(actor.board.blocks().size, 2_000);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.blocks().size, 1_000);
});
