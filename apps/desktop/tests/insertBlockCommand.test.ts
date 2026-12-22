/**
 * @module
 * Putting a block into a connector through the board actor (#45): `board.connector.insert_block`
 * adds a sticky in the line's middle, the line running to it and a second in the same style from
 * it to the old end, its anchor kept; labels stay on their halves; one undo puts the line back
 * as it was; every replica agrees. A free-ended line splits too. A connector that is gone, an end
 * removed in the same command, a kind no line can join and hostile inputs are refused by name,
 * nothing half written.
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
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, stickies a (at 0) and b (at 800),
 * and ab from a's right side to b's left, dashed, labeled "yes" near its start and "no" near its
 * end.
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
  await send(person.run(BOARD, [
    sticky("a", 0),
    sticky("b", 800),
    {
      command: "board.connector.add",
      input: {
        id: "ab",
        from: "a",
        to: "b",
        fromAnchor: "right",
        toAnchor: "left",
        style: { shape: "straight", stroke: "dashed" },
        labels: [
          { id: "l1", text: "yes", position: 0.2 },
          { id: "l2", text: "no", position: 0.75 },
        ],
      },
    },
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a sticky 200 square at x.
 */
function sticky(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200 } },
  };
}

/**
 * The call that puts a block of `kind` into `id`.
 */
function insert(id: string, kind = "sticky", at?: { x: number; y: number }): CommandCall {
  return {
    command: "board.connector.insert_block",
    input: { id, kind, ...(at === undefined ? {} : { at }) },
  };
}

Deno.test("insert block: a sticky in the middle, the line split in its style, labels on their halves", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const blocks = actor.board.blockCount;
  const done = await send(person.run(BOARD, [insert("ab")]));
  assertEquals(done.type, "done");
  assertEquals(actor.board.blockCount, blocks + 1, "one block added");
  const added = [...actor.board.blocks().values()].find((block) => !["a", "b"].includes(block.id));
  assert(added !== undefined && added.kind === "sticky");
  // Centered between a's middle (100, 100) and b's (900, 100).
  assertEquals(added.x + added.w / 2, 500);
  assertEquals(added.y + added.h / 2, 100);
  const first = actor.board.connector("ab");
  assertEquals([first?.from, first?.to, first?.fromAnchor], ["a", added.id, "right"]);
  assertEquals(first?.labels, [{ id: "l1", text: "yes", position: 0.4 }]);
  const second = [...actor.board.connectors().values()].find((line) => line.id !== "ab");
  assertEquals([second?.from, second?.to, second?.toAnchor], [added.id, "b", "left"]);
  // A straight line stores no shape, so its half reads the same.
  assertEquals(second?.style, first?.style, "the same style");
  assertEquals(second?.style, { stroke: "dashed" });
  assertEquals(second?.labels, [{ id: "l2", text: "no", position: 0.5 }]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(agent.replica(BOARD)?.connectors().size, 2, "every replica agrees");
  // One undo puts the line back as it was.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.blockCount, blocks);
  assertEquals(actor.board.connectors().size, 1);
  const back = actor.board.connector("ab");
  assertEquals([back?.from, back?.to, back?.toAnchor], ["a", "b", "left"]);
  assertEquals(back?.labels?.map((label) => [label.id, label.position]), [["l1", 0.2], [
    "l2",
    0.75,
  ]]);
});

Deno.test("insert block: at a point given, and into a line with a free end", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{
    command: "board.connector.add",
    input: { id: "free", from: "a", to: { x: 100, y: 1000 } },
  }]));
  const done = await send(person.run(BOARD, [insert("free", "note", { x: 100, y: 600 })]));
  assertEquals(done.type, "done");
  const note = [...actor.board.blocks().values()].find((block) => block.kind === "note");
  assert(note !== undefined);
  assertEquals([note.x + note.w / 2, note.y + note.h / 2], [100, 600]);
  const tail = [...actor.board.connectors().values()].find((line) => line.from === note.id);
  assertEquals(tail?.to, { x: 100, y: 1000 }, "the free end stays free on its half");
});

Deno.test("hostile: a line gone, an end removed with it, a kind no line joins: refused, nothing written", async () => {
  const { actor, agent, send } = await setup();
  const before = [actor.board.blockCount, actor.board.connectors().size];
  const refused = async (calls: CommandCall[], code: string) => {
    const answer = await send(agent.run(BOARD, calls));
    assertEquals(answer.type, "refused", JSON.stringify(calls));
    if (answer.type === "refused") assertEquals(answer.code, code, JSON.stringify(calls));
    assertEquals([actor.board.blockCount, actor.board.connectors().size], before);
  };
  await refused([insert("gone")], "missing");
  // An end removed in the same command takes the line with it.
  await refused([{ command: "board.block.remove", input: { id: "b" } }, insert("ab")], "missing");
  for (const kind of ["frame", "group", "image", "boardLink", "stroke"]) {
    await refused([insert("ab", kind)], "bad_block");
  }
  for (const word of PROTOTYPE_WORDS) await refused([insert(word)], "missing");
  await refused([insert("ab", "sticky", { x: 2e9, y: 0 })], "invalid");
});

/**
 * The call that puts a block of `kind` into `id` at `place`.
 */
function insertAt(id: string, place: unknown, kind = "sticky"): CommandCall {
  return { command: "board.connector.insert_block", input: { id, kind, place } };
}

Deno.test("insert block at the end: a block past the end, a connector in the line's style, one undo step (#1901)", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const blocks = actor.board.blockCount;
  const done = await send(person.run(BOARD, [insertAt("ab", "end")]));
  assertEquals(done.type, "done");
  assertEquals(actor.board.blockCount, blocks + 1, "one block added");
  const added = [...actor.board.blocks().values()].find((block) => !["a", "b"].includes(block.id));
  assert(added !== undefined && added.kind === "sticky");
  // b spans 800 to 1000 and the line runs right: the block sits a gap of 80 past it, its middle
  // half its width further, at the line's height.
  assertEquals(added.x, 1000 + 80);
  assertEquals(added.y + added.h / 2, 100);
  // The line itself keeps its ends and its labels; a second connector in its style joins b to the block.
  const first = actor.board.connector("ab");
  assertEquals([first?.from, first?.to], ["a", "b"]);
  assertEquals(first?.labels?.length, 2);
  const second = [...actor.board.connectors().values()].find((line) => line.id !== "ab");
  assertEquals([second?.from, second?.to], ["b", added.id]);
  assertEquals(second?.style, { stroke: "dashed" });
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(agent.replica(BOARD)?.blocks().size, blocks + 1, "every replica agrees");
  // One undo takes the block and its connector away together.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.blockCount, blocks);
  assertEquals(actor.board.connectors().size, 1);
});

Deno.test("insert block at the end: a free end moves onto the block, at a point given, and a line with no length", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{
    command: "board.connector.add",
    input: { id: "free", from: "a", to: { x: 100, y: 1000 } },
  }, {
    command: "board.connector.add",
    input: { id: "loop", from: "a", to: "a" },
  }]));
  const done = await send(person.run(BOARD, [insertAt("free", "end", "note")]));
  assertEquals(done.type, "done");
  const note = [...actor.board.blocks().values()].find((block) => block.kind === "note");
  assert(note !== undefined);
  // The line runs down from a's middle to the free end, so the note sits below it.
  assertEquals(note.x + note.w / 2, 100);
  assert(note.y > 1000, "past the free end");
  assertEquals(actor.board.connector("free")?.to, note.id, "the free end now ends on the block");
  assertEquals(actor.board.connectors().size, 3, "no second connector for a free end");
  // A line from a block to itself has no direction: the block goes to its right.
  const looped = await send(person.run(BOARD, [insertAt("loop", "end")]));
  assertEquals(looped.type, "done");
  const right = [...actor.board.blocks().values()].filter((block) => block.kind === "sticky")
    .find((block) => !["a", "b"].includes(block.id));
  assert(right !== undefined && right.x >= 200 + 80, "to the right of a");
  // At a point given, the block is centered on it.
  const at = await send(person.run(BOARD, [{
    command: "board.connector.insert_block",
    input: { id: "ab", kind: "sticky", place: "end", at: { x: 500, y: 900 } },
  }]));
  assertEquals(at.type, "done");
  const placed = [...actor.board.blocks().values()].find((block) =>
    block.x + block.w / 2 === 500 && block.y + block.h / 2 === 900
  );
  assert(placed !== undefined);
});

Deno.test("hostile: a place no build names is refused by name, nothing written", async () => {
  const { actor, agent, send } = await setup();
  const before = [actor.board.blockCount, actor.board.connectors().size];
  const places: unknown[] = [
    "middle",
    "End",
    " end",
    "end ",
    "",
    // A Cyrillic e in "end", and a long run of text.
    "\u0435nd",
    "x".repeat(100_000),
    5,
    null,
    true,
    {},
    [],
    ["end"],
    { place: "end" },
    ...PROTOTYPE_WORDS,
  ];
  for (const place of places) {
    const answer = await send(agent.run(BOARD, [insertAt("ab", place)]));
    assertEquals(answer.type, "refused", String(place).slice(0, 20));
    if (answer.type === "refused") {
      assertEquals(answer.code, "invalid", String(place).slice(0, 20));
      assert(answer.message.includes("place"), `names place: ${answer.message.slice(0, 120)}`);
    }
    assertEquals([actor.board.blockCount, actor.board.connectors().size], before);
  }
  // At the end, a kind no line joins, a line that is gone, an end removed and a point past the
  // board are refused as the middle is.
  const refused = async (calls: CommandCall[], code: string) => {
    const answer = await send(agent.run(BOARD, calls));
    assertEquals(answer.type, "refused", JSON.stringify(calls).slice(0, 100));
    if (answer.type === "refused") assertEquals(answer.code, code);
    assertEquals([actor.board.blockCount, actor.board.connectors().size], before);
  };
  await refused([insertAt("gone", "end")], "missing");
  await refused(
    [{ command: "board.block.remove", input: { id: "b" } }, insertAt("ab", "end")],
    "missing",
  );
  for (const kind of ["frame", "group", "image", "boardLink", "stroke"]) {
    await refused([insertAt("ab", "end", kind)], "bad_block");
  }
  for (const word of PROTOTYPE_WORDS) await refused([insertAt(word, "end")], "missing");
  await refused([{
    command: "board.connector.insert_block",
    input: { id: "ab", kind: "sticky", place: "end", at: { x: 2e9, y: 0 } },
  }], "invalid");
});
