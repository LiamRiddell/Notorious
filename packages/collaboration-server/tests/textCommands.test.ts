/**
 * @module
 * The text block through the board actor (#171, ADR-0079): `board.text.scale` scales its type and
 * its box as one change and one undo step, about the corner or the center it keeps, held from 1 to
 * 1,000; a side drag's resize and width mode are one change too; the board refuses a type
 * size outside 1 to 1,000 and a scale of another kind's block by name; and a resize sent with an
 * edit's typing undoes with it.
 */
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
 * A server with one board, a person and an agent on it, a text block and a note.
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
    {
      command: "board.block.add",
      input: { block: { id: "t1", kind: "textBlock", x: 100, y: 100, w: 200, h: 40, text: "Big" } },
    },
    {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 400, w: 320, h: 180 } },
    },
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * The call that scales a text block.
 */
function scale(id: string, factor: number, anchor?: string): CommandCall {
  return {
    command: "board.text.scale",
    input: anchor === undefined ? { id, factor } : { id, factor, anchor },
  };
}

/**
 * A block's box and type size, as one row.
 */
function shape(board: Board, id: string): (number | string | undefined)[] {
  const block = board.block(id);
  return [block?.x, block?.y, block?.w, block?.h, block?.style.fontSize];
}

Deno.test("text commands: a corner scale doubles the type and the box as one undo step", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [scale("t1", 2)]));
  assertEquals(done.type, "done");
  assertEquals(shape(actor.board, "t1"), [100, 100, 400, 80, 48]);
  clock.advance(BATCH_MS);
  await settle();
  const replica = present(agent.replica(BOARD), "replica");
  assertEquals(shape(replica, "t1"), [100, 100, 400, 80, 48]);
  await send(person.history(BOARD, "undo"));
  assertEquals(shape(actor.board, "t1"), [100, 100, 200, 40, undefined]);
  await send(person.history(BOARD, "redo"));
  assertEquals(shape(actor.board, "t1"), [100, 100, 400, 80, 48]);
});

Deno.test("text commands: a scale keeps its anchor where it is", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [scale("t1", 2, "bottom-right")]));
  // The bottom right corner stays at 300, 140.
  assertEquals(shape(actor.board, "t1"), [-100, 60, 400, 80, 48]);
  await send(person.run(BOARD, [scale("t1", 0.5, "center")]));
  assertEquals(shape(actor.board, "t1"), [0, 80, 200, 40, 24]);
});

Deno.test("text commands: the type holds at 1,000 and the box follows the size it lands on", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [scale("t1", 100)]));
  const [, , w, h, size] = shape(actor.board, "t1");
  assertEquals(size, 1000);
  // 1,000 is 41.67 times 24, so the box grows by that, not by 100.
  assertEquals([w, h], [8333.33, 1666.67]);
});

Deno.test("text commands: the board refuses what a text block does not take, by name", async () => {
  const { actor, person, agent, send } = await setup();
  const note = await send(agent.run(BOARD, [scale("n1", 2)]));
  assert(note.type === "refused");
  assertEquals(note.code, "bad_block");
  assert(note.message.includes("a note"), note.message);
  const missing = await send(agent.run(BOARD, [scale("gone", 2)]));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  for (const factor of [0, -1, Number.NaN, 1e9]) {
    const bad = await send(agent.run(BOARD, [scale("t1", factor)]));
    assertEquals(bad.type, "refused", String(factor));
  }
  const big = await send(person.run(BOARD, [{
    command: "board.block.style",
    input: { ids: ["t1"], patch: { fontSize: 1001 } },
  }]));
  assertEquals(big.type, "refused");
  for (const anchor of [...PROTOTYPE_WORDS, "middle"]) {
    const bad = await send(person.run(BOARD, [scale("t1", 2, anchor)]));
    assertEquals(bad.type, "refused", anchor);
  }
  assertEquals(shape(actor.board, "t1"), [100, 100, 200, 40, undefined]);
});

Deno.test("text commands: a side drag's width and width mode are one undo step", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [
    { command: "board.block.resize", input: { id: "t1", w: 300, h: 40 } },
    { command: "board.block.style", input: { ids: ["t1"], patch: { widthMode: "fixed" } } },
  ]));
  assertEquals(actor.board.block("t1")?.w, 300);
  assertEquals(actor.board.block("t1")?.style.widthMode, "fixed");
  assertEquals(actor.board.block("t1")?.style.fontSize, undefined, "the type is unchanged");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("t1")?.w, 200);
  assertEquals(actor.board.block("t1")?.style, {});
});

Deno.test("text commands: a size sent with an edit's typing undoes with it", async () => {
  const { actor, person, send } = await setup();
  // Two runs of one edit's group: its typing, then the size its card was drawn at.
  const group = "e-abcdefabcdef";
  await send(person.run(
    BOARD,
    [{
      command: "board.text.insert",
      input: { id: "t1", at: 3, text: " idea" },
    }],
    null,
    group,
  ));
  await send(person.run(
    BOARD,
    [{
      command: "board.block.resize",
      input: { id: "t1", w: 260, h: 40 },
    }],
    null,
    group,
  ));
  assertEquals(actor.board.block("t1")?.text, "Big idea");
  assertEquals(actor.board.block("t1")?.w, 260);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("t1")?.text, "Big");
  assertEquals(actor.board.block("t1")?.w, 200);
});
