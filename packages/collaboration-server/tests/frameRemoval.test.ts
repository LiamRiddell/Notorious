/**
 * @module
 * Removing a frame through the board actor (#142, ADR-0093): `board.block.remove` with contents
 * takes the frame, everything it holds at any depth and every connector touching them, as one
 * change that one undo brings back whole; a block locked in place stays where it is with what it
 * holds, handed to the nearest frame left around it; a block someone else holds refuses the whole
 * removal naming them; without contents a frame's blocks go to the frame around it.
 * `board.frame.unwrap`, the frames plugin's, is tested with the app's composition
 * (`apps/desktop/tests/frameUnwrap.test.ts`).
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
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

const BOARD = "01JB8Q00000000000000000DFX";

/**
 * A server with one board, a person (Ana) and an agent subscribed. Frame f1 holds sticky a, note
 * b and frame f2, which holds stickies c and d; note n sits outside. Connectors: ab inside f1,
 * bn from b out to n, cn from c out to n, and f1n from the frame itself to n.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["agent", "Research agent"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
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
  // The person makes the board; their editing locks end before the test begins.
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add("f1", "frame", 0, 0, 1_200),
    add("a", "sticky", 50, 50, 200, "f1"),
    add("b", "note", 300, 50, 200, "f1"),
    add("f2", "frame", 100, 400, 600, "f1"),
    add("c", "sticky", 150, 450, 200, "f2"),
    add("d", "sticky", 400, 450, 200, "f2"),
    add("n", "note", 3_000, 0, 300),
    connect("ab", "a", "b"),
    connect("bn", "b", "n"),
    connect("cn", "c", "n"),
    connect("f1n", "f1", "n"),
    { command: "board.text.insert", input: { id: "b", at: 0, text: "Plan" } },
  ]));
  const idle = () => clock.advance(EDITING_IDLE_MS + 1);
  idle();
  return { actor, person, agent, send, clock, idle };
}

/**
 * A call that adds a square block.
 */
function add(
  id: string,
  kind: string,
  x: number,
  y: number,
  size: number,
  parent?: string,
): CommandCall {
  const block = { id, kind, x, y, w: size, h: size, ...(parent === undefined ? {} : { parent }) };
  return { command: "board.block.add", input: { block } };
}

/**
 * A call that connects two blocks.
 */
function connect(id: string, from: string, to: string): CommandCall {
  return { command: "board.connector.add", input: { id, from, to } };
}

/**
 * A call that removes a block, with its contents when `contents` says so.
 */
function remove(id: unknown, contents?: unknown): CommandCall {
  return {
    command: "board.block.remove",
    input: contents === undefined ? { id } : { id, contents },
  };
}

/**
 * Everything the board holds, blocks and connectors, sorted, to compare a board before and after.
 */
function snapshot(board: Board | undefined): string {
  if (board === undefined) return "";
  // The author is the last writer, so a restore stamps the writer who restored it.
  const blocks = [...board.blocks().values()].map(({ author: _author, ...rest }) => rest).sort((
    x,
    y,
  ) => x.id.localeCompare(y.id));
  const connectors = [...board.connectors().values()].sort((x, y) => x.id.localeCompare(y.id));
  return JSON.stringify({ blocks, connectors });
}

/**
 * The ids of the blocks and of the connectors on a board, sorted.
 */
function ids(board: Board | undefined): [string[], string[]] {
  if (board === undefined) return [[], []];
  return [[...board.blocks().keys()].sort(), [...board.connectors().keys()].sort()];
}

Deno.test("frame removal: contents go with the frame in one change, and one undo brings all back", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = snapshot(actor.board);
  const done = await send(person.run(BOARD, [remove("f1", true)]));
  assertEquals(done.type, "done");
  assertEquals(ids(actor.board), [["n"], []]);
  clock.advance(BATCH_MS);
  await settle();
  // The agent's replica agrees.
  assertEquals(ids(agent.replica(BOARD)), [["n"], []]);
  // One undo step brings back every block with its frame, text, place and stacking key, and
  // every connector.
  const undone = await send(person.history(BOARD, "undo"));
  assertEquals(undone.type, "done");
  assertEquals(snapshot(actor.board), before);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(snapshot(agent.replica(BOARD)), before);
  await send(person.history(BOARD, "redo"));
  assertEquals(ids(actor.board), [["n"], []]);
});

Deno.test("frame removal: without contents, what a frame holds goes to the frame around it", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [remove("f2")]));
  assertEquals([actor.board.block("c")?.parent, actor.board.block("d")?.parent], ["f1", "f1"]);
  assertEquals([actor.board.block("c")?.x, actor.board.block("c")?.y], [150, 450]);
  await send(person.run(BOARD, [remove("f1", false)]));
  assertEquals(ids(actor.board), [["a", "b", "c", "d", "n"], ["ab", "bn", "cn"]]);
  assertEquals(actor.board.block("c")?.parent, null);
});

Deno.test("frame removal: a locked card stays where it is, in the nearest frame left", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["c"] } }]));
  idle();
  const before = snapshot(actor.board);
  // Removing the inner frame hands the locked card to the outer one.
  assertEquals((await send(agent.run(BOARD, [remove("f2", true)]))).type, "done");
  assertEquals(actor.board.block("c")?.parent, "f1");
  assertEquals(actor.board.hasBlock("d"), false);
  // Removing the outer frame leaves it on the board, where it was, still locked.
  assertEquals((await send(agent.run(BOARD, [remove("f1", true)]))).type, "done");
  const card = actor.board.block("c");
  assertEquals([card?.parent, card?.x, card?.y, card?.locked], [null, 150, 450, true]);
  assertEquals(ids(actor.board), [["c", "n"], ["cn"]]);
  // Two undo steps put everything back as it was.
  await send(agent.history(BOARD, "undo"));
  await send(agent.history(BOARD, "undo"));
  assertEquals(snapshot(actor.board), before);
});

Deno.test("frame removal: a locked frame inside stays with everything it holds", async () => {
  const { actor, person, send, idle } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["f2"] } }]));
  idle();
  assertEquals((await send(person.run(BOARD, [remove("f1", true)]))).type, "done");
  assertEquals(ids(actor.board), [["c", "d", "f2", "n"], ["cn"]]);
  assertEquals(actor.board.block("f2")?.parent, null);
  assertEquals([actor.board.block("c")?.parent, actor.board.block("d")?.parent], ["f2", "f2"]);
});

Deno.test("frame removal: a frame locked in place refuses its removal, contents and all", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["f1"] } }]));
  idle();
  const before = snapshot(actor.board);
  const refused = await send(agent.run(BOARD, [remove("f1", true)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assert(refused.message.startsWith("Locked by Ana"), refused.message);
  assertEquals(snapshot(actor.board), before);
});

Deno.test("frame removal: a card someone else holds refuses the whole removal, naming them", async () => {
  const { actor, person, agent, send } = await setup();
  assertEquals((await send(agent.lock(BOARD, ["d"]))).type, "done");
  const before = snapshot(actor.board);
  const refused = await send(person.run(BOARD, [remove("f1", true)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked");
  assertEquals(refused.locks.map((held) => held.holder.name), ["Research agent"]);
  assertEquals(snapshot(actor.board), before);
  // Once the agent lets go, the removal goes through.
  assertEquals((await send(agent.unlock(BOARD, ["d"]))).type, "done");
  assertEquals((await send(person.run(BOARD, [remove("f1", true)]))).type, "done");
  assertEquals(ids(actor.board), [["n"], []]);
});

Deno.test("frame removal: a card moved out first survives; one moved in first goes with the frame", async () => {
  const { actor, person, agent, send, clock, idle } = await setup();
  // The agent moves one card out and a note in; then the person removes the frame, which sees
  // the board as the agent left it.
  assertEquals(
    (await send(agent.run(BOARD, [
      { command: "board.block.reparent", input: { id: "a", parent: null } },
      { command: "board.block.move", input: { id: "a", x: 2_000, y: 0 } },
      { command: "board.block.reparent", input: { id: "n", parent: "f2" } },
    ]))).type,
    "done",
  );
  // While the agent is still editing them, the removal waits, changing nothing.
  const early = await send(person.run(BOARD, [remove("f1", true)]));
  assert(early.type === "refused");
  assertEquals(early.code, "locked");
  assertEquals(actor.board.blockCount, 7);
  idle();
  assertEquals((await send(person.run(BOARD, [remove("f1", true)]))).type, "done");
  assertEquals(ids(actor.board), [["a"], []]);
  assertEquals(actor.board.block("a")?.parent, null);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(snapshot(agent.replica(BOARD)), snapshot(actor.board));
});

Deno.test("frame removal: a move into a frame removed first is refused, never orphaned", async () => {
  const { actor, person, agent, clock } = await setup();
  // Sent in the same batch, the person's removal is ordered first; the agent's later edits name
  // blocks that are gone and are refused whole.
  const removal = person.run(BOARD, [remove("f1", true)]);
  const out = agent.run(BOARD, [
    { command: "board.block.reparent", input: { id: "a", parent: null } },
  ]);
  const into = agent.run(BOARD, [
    { command: "board.block.reparent", input: { id: "n", parent: "f2" } },
  ]);
  await settle();
  clock.advance(BATCH_MS);
  await settle();
  assertEquals((await removal).type, "done");
  for (const late of [await out, await into]) {
    assert(late.type === "refused");
    assertEquals(late.code, "missing");
  }
  assertEquals(ids(actor.board), [["n"], []]);
  assertEquals(actor.board.block("n")?.parent, null);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(snapshot(agent.replica(BOARD)), snapshot(actor.board));
});

Deno.test("frame removal: a frame and a block inside it removed in one run is refused whole", async () => {
  const { actor, person, send } = await setup();
  const before = snapshot(actor.board);
  // The frame's removal takes c already; c's own removal then names a block that is gone.
  const refused = await send(person.run(BOARD, [remove("f1", true), remove("c", true)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "missing");
  assertEquals(snapshot(actor.board), before);
});

Deno.test("hostile: removal inputs that are not a block id or true or false are refused", async () => {
  const { actor, agent, send } = await setup();
  const before = snapshot(actor.board);
  const hostile: unknown[][] = [
    ["f1", "true"],
    ["f1", 1],
    ["f1", { valueOf: () => true }],
    ["f１", true],
    ["f1​", true],
    ["<script>alert(1)</script>", true],
    ["x".repeat(65), true],
    ["missing", true],
    ...PROTOTYPE_WORDS.map((word) => [word, true]),
  ];
  await expectPrototypeUntouched(async () => {
    for (const [id, contents] of hostile) {
      const refused = await send(agent.run(BOARD, [remove(id, contents)]));
      assert(refused.type === "refused", `${String(id)} ${String(contents)}`);
    }
  });
  assertEquals(snapshot(actor.board), before);
});

Deno.test("frame removal: 2,000 blocks in nested frames go in one change and come back in one undo", async () => {
  const { actor, person, send } = await setup();
  const calls: CommandCall[] = [add("big", "frame", 10_000, 0, 20_000)];
  for (let frame = 0; frame < 20; frame++) {
    const id = `g${frame}`;
    calls.push(add(id, "frame", 10_000 + frame * 900, 100, 850, "big"));
    for (let card = 0; card < 99; card++) {
      calls.push(add(`${id}k${card}`, "sticky", 10_000 + frame * 900 + card, 120, 50, id));
    }
  }
  // Added a few hundred at a time, as a person's runs would be, then removed in one change.
  for (let at = 0; at < calls.length; at += 400) {
    assertEquals((await send(person.run(BOARD, calls.slice(at, at + 400)))).type, "done");
  }
  const before = snapshot(actor.board);
  const count = actor.board.blockCount;
  const done = await send(person.run(BOARD, [remove("big", true)]));
  assertEquals(done.type, "done");
  assertEquals(actor.board.blockCount, count - 2_001);
  await send(person.history(BOARD, "undo"));
  assertEquals(snapshot(actor.board), before);
});
