/**
 * @module
 * Clear content through the board actor (ADR-0417 N1): `board.block.clear_content` empties the
 * text of blocks, a note's heading and body, a sticky's title line and text, a text block's, and
 * keeps the blocks, many as one change and one undo step. A frame's name stays; a block with
 * nothing to clear is left as it is; a block locked in place refuses it; hostile ids are refused.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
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
 * A server with one board, a person and an agent subscribed, a sticky s, a note n, a frame f and a
 * text block t, each holding text.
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
    add({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, title: "Ask", text: "Pack" }),
    add({ id: "n", kind: "note", x: 600, y: 0, w: 320, h: 180, title: "Trip", text: "a hat" }),
    add({ id: "f", kind: "frame", x: 0, y: 1000, w: 720, h: 460, title: "Plan" }),
    add({ id: "t", kind: "textBlock", x: 0, y: 2000, w: 180, h: 42, text: "Words" }),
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
 * A call that clears blocks' content.
 */
function clear(ids: readonly unknown[]): CommandCall {
  return { command: "board.block.clear_content", input: { ids } };
}

/**
 * Block `id`'s title and text as the board reads them.
 */
function words(board: Board | undefined, id: string): string[] {
  const block = board?.block(id);
  return [block?.title ?? "gone", block?.text ?? "gone"];
}

Deno.test("clear content: a sticky, a note and a text block empty in one change and one undo", async () => {
  const { actor, person, send } = await setup();
  const done = await send(person.run(BOARD, [clear(["s", "n", "t"])]));
  assert(done.type === "done");
  assertEquals([words(actor.board, "s"), words(actor.board, "n"), words(actor.board, "t")], [
    ["", ""],
    ["", ""],
    ["", ""],
  ]);
  // The blocks stay where they were.
  assertEquals(actor.board.block("s")?.w, 200);
  await send(person.history(BOARD, "undo"));
  assertEquals([words(actor.board, "s"), words(actor.board, "n"), words(actor.board, "t")], [
    ["Ask", "Pack"],
    ["Trip", "a hat"],
    ["", "Words"],
  ]);
});

Deno.test("clear content: a frame's name stays, and nothing to clear changes nothing", async () => {
  const { actor, person, send } = await setup();
  const frame = await send(person.run(BOARD, [clear(["f"])]));
  assert(frame.type === "done");
  assertEquals(frame.seq, null, "a frame's name names it; it is no content");
  assertEquals(words(actor.board, "f"), ["Plan", ""]);
  await send(person.run(BOARD, [clear(["t"])]));
  const again = await send(person.run(BOARD, [clear(["t"])]));
  assert(again.type === "done");
  assertEquals(again.seq, null, "an empty block is left as it is");
});

Deno.test("clear content: a block locked in place refuses it by name, and nothing changes", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["s"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const refused = await send(agent.run(BOARD, [clear(["s", "n"])]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assertEquals(words(actor.board, "n"), ["Trip", "a hat"], "nothing changed");
});

Deno.test("clear content: hostile ids are refused whole, leaving the board as it was", async () => {
  const { actor, agent, send } = await setup();
  const hostile = [["__proto__"], ["constructor"], ["s", "s"], [], ["gone"], ["ѕ"], ["<b>s</b>"]];
  for (const ids of hostile) {
    const refused = await send(agent.run(BOARD, [clear(ids)]));
    assert(refused.type === "refused", JSON.stringify(ids));
  }
  assertEquals(words(actor.board, "s"), ["Ask", "Pack"]);
  const many = Array.from({ length: 1_001 }, (_, at) => `b${at}`);
  const tooMany = await send(agent.run(BOARD, [clear(many)]));
  assert(tooMany.type === "refused");
});
