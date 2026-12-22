/**
 * @module
 * What one command reads once (ADR-0127): the board keeps each block's map, kind and style
 * fields for the length of a command, and its spatial index follows the board's own committed
 * changes without reading the board again. Through the board actor: a block styled twice in one
 * command is undone and redone exactly, an undo of a restyle over many blocks leaves a field
 * someone else changed since, a duplicate is placed by where blocks are after a move or another
 * writer's frame, and every replica reads the same board.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board, DUPLICATE_GAP } from "@notorious/model";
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
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a block of `kind` at a place.
 */
function add(id: string, kind: string, x: number, y: number, size = 200): CommandCall {
  return { command: "board.block.add", input: { block: { id, kind, x, y, w: size, h: size } } };
}

/**
 * The call that styles blocks.
 */
function style(ids: readonly string[], patch: Record<string, unknown>): CommandCall {
  return { command: "board.block.style", input: { ids, patch } };
}

/**
 * Every block on a board as a sorted list of plain values, to compare replicas.
 */
function everything(board: Board | undefined): string {
  return JSON.stringify(
    [...(board?.blocks().values() ?? [])].sort((first, second) => (first.id < second.id ? -1 : 1)),
  );
}

Deno.test("command reads: a sticky styled twice in one command undoes and redoes exactly", async () => {
  const { actor, person, send } = await setup([add("s1", "sticky", 0, 0)]);
  await send(person.run(BOARD, [style(["s1"], { fill: "red", textAlign: "left" })]));
  const done = await send(person.run(BOARD, [
    style(["s1"], { fill: "blue" }),
    style(["s1"], { fill: "pink", textAlign: null }),
    style(["s1"], { fill: "green" }),
  ]));
  assertEquals(done.type, "done");
  assertEquals(actor.board.block("s1")?.style, { fill: "green" });
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("s1")?.style, { fill: "red", textAlign: "left" });
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.block("s1")?.style, { fill: "green" });
});

Deno.test("command reads: undoing a restyle of 300 blocks leaves the one someone changed since", async () => {
  const ids = Array.from({ length: 300 }, (_, index) => `s${index}`);
  const { actor, person, agent, send, clock } = await setup(
    ids.map((id, index) => add(id, "sticky", (index % 20) * 250, Math.floor(index / 20) * 250)),
  );
  await send(person.run(BOARD, [style(ids, { fill: "pink" })]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.run(BOARD, [style(["s7"], { fill: "green" })]));
  const undone = await send(person.history(BOARD, "undo"));
  assertEquals(undone.type, "done");
  assertEquals(actor.board.block("s7")?.style.fill, "green");
  assertEquals(actor.board.block("s0")?.style.fill, undefined);
  assertEquals(actor.board.block("s299")?.style.fill, undefined);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(everything(person.replica(BOARD)), everything(actor.board));
  assertEquals(everything(agent.replica(BOARD)), everything(actor.board));
});

Deno.test("command reads: a duplicate is placed by where the last copy was moved to", async () => {
  const { actor, person, send } = await setup([add("s1", "sticky", 0, 0)]);
  const first = await send(person.run(BOARD, [
    { command: "board.block.duplicate", input: { blocks: ["s1"] } },
  ]));
  const copy = present(first.type === "done" ? first.created?.[0] : undefined, "the first copy");
  assertEquals(actor.board.placeOf(copy), { x: 200 + DUPLICATE_GAP, y: 0 });
  // The copy moves away, so the place to the right of the original is free again.
  await send(person.run(BOARD, [
    { command: "board.block.move", input: { id: copy, x: 200 + DUPLICATE_GAP, y: 2000 } },
  ]));
  const second = await send(person.run(BOARD, [
    { command: "board.block.duplicate", input: { blocks: ["s1"] } },
  ]));
  const again = present(second.type === "done" ? second.created?.[0] : undefined, "a copy");
  assertEquals(actor.board.placeOf(again), { x: 200 + DUPLICATE_GAP, y: 0 });
});

Deno.test("command reads: a duplicate joins a frame another writer drew where it lands", async () => {
  const { actor, person, agent, send, clock } = await setup([add("s1", "sticky", 0, 0)]);
  // The board's index has seen the sticky; the frame arrives from the agent, who then pauses.
  await send(person.run(BOARD, [{ command: "board.block.duplicate", input: { blocks: ["s1"] } }]));
  await send(person.history(BOARD, "undo"));
  await send(agent.run(BOARD, [add("frame", "frame", 220, -100, 1000)]));
  clock.advance(EDITING_IDLE_MS + 1);
  const reply = await send(person.run(BOARD, [
    { command: "board.block.duplicate", input: { blocks: ["s1"], direction: "right" } },
  ]));
  const copy = present(reply.type === "done" ? reply.created?.[0] : undefined, "the copy");
  assertEquals(actor.board.parentOf(copy), "frame");
});

Deno.test("command reads: a refused restyle changes nothing and the next one reads afresh", async () => {
  const { actor, person, send } = await setup([
    add("s1", "sticky", 0, 0),
    add("n1", "note", 300, 0),
  ]);
  // White is no sticky color, nor a custom hex (#1800), so the whole command is refused.
  const refused = await send(person.run(BOARD, [style(["n1", "s1"], { fill: "white" })]));
  assertEquals(refused.type, "refused");
  assertEquals(actor.board.block("n1")?.style.fill, undefined);
  await send(person.run(BOARD, [style(["n1", "s1"], { fill: "blue" })]));
  await send(person.history(BOARD, "undo"));
  assertEquals([actor.board.block("n1")?.style.fill, actor.board.block("s1")?.style.fill], [
    undefined,
    undefined,
  ]);
});
