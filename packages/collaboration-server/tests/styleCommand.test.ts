/**
 * @module
 * `board.block.style` through the board actor (ADR-0056): one command styles one block or many
 * as one change and one undo step, is refused whole when any block is missing, held by someone
 * else or refuses a field, reaches every replica the same, and is undone and redone field by
 * field. An agent and a person get the same answers.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, STICKY_COLORS } from "@notorious/model";
import { type CommandCall, parseClientMessage } from "@notorious/protocol";
import { MAX_STYLED_BLOCKS } from "@notorious/commands";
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
 * A server with one board, a person and an agent subscribed to it, three stickies and a note.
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
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add("s1", "sticky"),
    add("s2", "sticky"),
    add("s3", "sticky"),
    add("n1", "note"),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a block of a kind.
 */
function add(id: string, kind: string): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind, x: 0, y: 0, w: 220, h: 200 } },
  };
}

/**
 * The call that styles blocks.
 */
function style(ids: readonly string[], patch: Record<string, unknown>): CommandCall {
  return { command: "board.block.style", input: { ids, patch } };
}

/**
 * Each block's fill on a board, by id.
 */
function fills(board: Board | undefined, ids: readonly string[]): (string | undefined)[] {
  return ids.map((id) => board?.block(id)?.style.fill);
}

const STICKIES = ["s1", "s2", "s3"] as const;

Deno.test("style command: three stickies change in one change, one undo restores all", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [style(STICKIES, { fill: "pink" })]));
  assertEquals(done.type, "done");
  assertEquals(fills(actor.board, STICKIES), ["pink", "pink", "pink"]);
  clock.advance(BATCH_MS);
  await settle();
  // Every replica has the same board, the agent's included.
  assertEquals(fills(agent.replica(BOARD), STICKIES), ["pink", "pink", "pink"]);
  assertEquals(fills(person.replica(BOARD), STICKIES), ["pink", "pink", "pink"]);
  await send(person.history(BOARD, "undo"));
  assertEquals(fills(actor.board, STICKIES), [undefined, undefined, undefined]);
  assertEquals(actor.board.block("s1")?.style, {});
  await send(person.history(BOARD, "redo"));
  assertEquals(fills(actor.board, STICKIES), ["pink", "pink", "pink"]);
});

Deno.test("style command: undo puts back each field as it was, set or not", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [style(["s1"], { fill: "blue", textAlign: "left" })]));
  await send(person.run(BOARD, [style(["s1", "s2"], { fill: "red", fontSize: 20 })]));
  assertEquals(actor.board.block("s1")?.style, { fill: "red", textAlign: "left", fontSize: 20 });
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("s1")?.style, { fill: "blue", textAlign: "left" });
  assertEquals(actor.board.block("s2")?.style, {});
  // A reset is undone back to the value it cleared.
  await send(person.run(BOARD, [style(["s1"], { fill: null })]));
  assertEquals(actor.board.block("s1")?.style, { textAlign: "left" });
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("s1")?.style, { fill: "blue", textAlign: "left" });
});

Deno.test("style command: an agent sending a board color for a sticky is refused with the sixteen", async () => {
  const { actor, agent, send } = await setup();
  const refused = await send(agent.run(BOARD, [style(STICKIES, { fill: "white" })]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "bad_style");
  for (const color of STICKY_COLORS) assert(refused.message.includes(color), color);
  assertEquals(fills(actor.board, STICKIES), [undefined, undefined, undefined]);
});

Deno.test("style command: a sticky takes a color of the person's own, and refuses a hostile one by name (#1800)", async () => {
  const { actor, person, agent, send } = await setup();
  const done = await send(person.run(BOARD, [style(["s1"], { fill: "#1a2b3c" })]));
  assertEquals(done.type, "done");
  assertEquals(fills(actor.board, ["s1"]), ["#1a2b3c"]);
  const hostile = [
    "red; background: url(x)",
    "<script>alert(1)</script>",
    "javascript:alert(1)",
    "#12345g",
    "#１２３４５６",
    "expression(alert(1))",
    "var(--board-color-pink)",
  ];
  for (const fill of hostile) {
    const refused = await send(agent.run(BOARD, [style(["s2"], { fill })]));
    assert(refused.type === "refused", fill);
    assert(refused.message.includes("fill"), refused.message);
  }
  assertEquals(fills(actor.board, ["s2"]), [undefined]);
});

Deno.test("style command: a rectangle sticky the tool adds, and its custom color, each undo in one step (#1800)", async () => {
  const { actor, person, send } = await setup();
  // A click with the tool on Rectangle, a custom color: one add, the box and style at once.
  const placed = await send(person.run(BOARD, [{
    command: "board.block.add",
    input: {
      block: {
        id: "wide",
        kind: "sticky",
        x: 0,
        y: 0,
        w: 300,
        h: 200,
        style: { fill: "#1a2b3c", stickyShape: "rectangle" },
      },
    },
  }]));
  assertEquals(placed.type, "done");
  const wide = actor.board.block("wide");
  assertEquals([wide?.w, wide?.h, wide?.style.stickyShape], [300, 200, "rectangle"]);
  // Another color picked, then undone: one step back to the first.
  await send(person.run(BOARD, [style(["wide"], { fill: "#abcdef" })]));
  await send(person.history(BOARD, "undo"));
  assertEquals(fills(actor.board, ["wide"]), ["#1a2b3c"]);
  // One more undo takes the sticky away whole.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("wide"), undefined);
});

Deno.test("style command: refused whole when one block is missing or refuses a field", async () => {
  const { actor, person, send } = await setup();
  const missing = await send(person.run(BOARD, [style(["s1", "gone"], { fill: "pink" })]));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  // A note takes a border; a sticky does not, so the whole change is refused.
  const mixed = await send(person.run(BOARD, [style(["n1", "s1"], { border: "pink" })]));
  assert(mixed.type === "refused");
  assertEquals(mixed.code, "bad_style");
  assert(mixed.message.includes("a sticky has no style field border"), mixed.message);
  assertEquals(actor.board.block("n1")?.style, {});
  assertEquals(fills(actor.board, STICKIES), [undefined, undefined, undefined]);
});

Deno.test("style command: a sticky held by someone else refuses the change, naming the holder", async () => {
  const { actor, person, agent, send } = await setup();
  assertEquals((await send(agent.lock(BOARD, ["s2"]))).type, "done");
  const refused = await send(person.run(BOARD, [style(STICKIES, { fill: "pink" })]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked");
  assertEquals(refused.locks.map((lock) => lock.holder.name), ["Agent 1"]);
  assertEquals(fills(actor.board, STICKIES), [undefined, undefined, undefined]);
});

Deno.test("style command: an agent disconnecting with a lock held lets the change through", async () => {
  const { actor, person, agent, send } = await setup();
  assertEquals((await send(agent.lock(BOARD, ["s1"]))).type, "done");
  agent.close();
  await settle();
  const done = await send(person.run(BOARD, [style(STICKIES, { fill: "green" })]));
  assertEquals(done.type, "done");
  assertEquals(fills(actor.board, STICKIES), ["green", "green", "green"]);
});

Deno.test("style command: hostile ids and patches are refused by the command's schema", async () => {
  const { actor, person, send } = await setup();
  const inputs: unknown[] = [
    { ids: [], patch: { fill: "pink" } },
    { ids: ["s1", "s1"], patch: { fill: "pink" } },
    { ids: ["s1"], patch: { fill: "#11223344" } },
    { ids: ["s1"], patch: { fill: 1e309 } },
    { ids: ["s1"], patch: { fontSize: Number.NaN } },
    { ids: ["s1"], patch: { fill: "x".repeat(1_000_000) } },
    { ids: ["s1"], patch: JSON.parse('{"__proto__": {"fill": "pink"}}') },
    { ids: ["s1"], patch: { constructor: "pink" } },
    { ids: Array.from({ length: MAX_STYLED_BLOCKS + 1 }, (_, index) => `b${index}`), patch: {} },
    { ids: ["s1"], patch: { fill: "pink" }, extra: true },
  ];
  for (const input of inputs) {
    const refused = await send(person.run(BOARD, [{ command: "board.block.style", input }]));
    assertEquals(refused.type, "refused", JSON.stringify(input).slice(0, 80));
  }
  for (const word of PROTOTYPE_WORDS) {
    const refused = await send(person.run(BOARD, [style([word], { fill: "pink" })]));
    assertEquals(refused.type, "refused", word);
  }
  assertEquals(fills(actor.board, STICKIES), [undefined, undefined, undefined]);
  // A style edit read straight off the wire is held to the same shape.
  const raw = parseClientMessage({
    type: "command",
    id: 1,
    board: BOARD,
    operations: [{ action: "style", id: "s1", style: { fill: "rgb(1,2,3)" } }],
    note: null,
  });
  assertEquals(raw.ok, false);
});

Deno.test("style command: 10,000 blocks change in one command and one undo", async () => {
  const { actor, person, send } = await setup();
  const ids = Array.from({ length: MAX_STYLED_BLOCKS }, (_, index) => `m${index}`);
  for (let start = 0; start < ids.length; start += 500) {
    const calls = ids.slice(start, start + 500).map((id) => add(id, "note"));
    assertEquals((await send(person.run(BOARD, calls))).type, "done");
  }
  const done = await send(person.run(BOARD, [style(ids, { fill: "blue", borderStyle: "dotted" })]));
  assertEquals(done.type, "done");
  assertEquals(actor.board.block("m9999")?.style, { fill: "blue", borderStyle: "dotted" });
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("m0")?.style, {});
  assertEquals(actor.board.block("m9999")?.style, {});
});
