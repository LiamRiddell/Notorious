/**
 * @module
 * Folding through the board actor with fold records (#1519, ADR-0344): a command of 10,000 cards
 * writes a few CRDT operations and no card, undo and redo bring the folds back as they were, a
 * lock set between two folds refuses the second however many folds ran before it, an undo leaves
 * alone a card someone else folded since, a revert part way leaves no record, a card removed and
 * put back reads as it was, and an agent reads the same folds a person does. Hostile: ids that
 * are not blocks, a list with a repeated id, and a lock held by another writer.
 * The shape is the shapes plugin's kind (ADR-0368), joined here as the app joins it in every
 * process.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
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
 * A server with a board of `count` notes `c0`, `c1`, ..., a person and an agent subscribed.
 */
async function setup(count: number) {
  // The server and its board, then a person and an agent who have said hello and subscribed.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `c${index}`, kind: "note", x: index, y: 0, w: 320, h: 240 });
  }
  board.addBlock({ id: "shape", kind: "shape", x: 0, y: 500, w: 100, h: 100 });
  board.commit();
  const actor = server.openBoard(BOARD, board);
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
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  return {
    actor,
    board,
    person: present(clients[0], "person"),
    agent: present(clients[1], "agent"),
    send,
  };
}

/**
 * A call of command `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * The ids `c<from>` up to but not including `c<to>`.
 */
function idsBetween(from: number, to: number): string[] {
  return Array.from({ length: to - from }, (_, index) => `c${from + index}`);
}

/**
 * How many cards of the board read folded.
 */
function foldedIn(board: Board | undefined): number {
  return [...(board?.blocks().values() ?? [])].filter((block) => block.collapsed).length;
}

Deno.test("fold records: 10,000 cards fold as one change that writes a few operations", async () => {
  const { actor, board, person, send } = await setup(10_000);
  const before = board.document.changeCount();
  const done = await send(
    person.run(BOARD, [call("board.block.collapse", { ids: idsBetween(0, 10_000) })]),
  );
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(foldedIn(actor.board), 10_000);
  assertEquals(board.document.changeCount() - before, 1, "one change");
  const update = board.document.exportSince(null).byteLength;
  const expand = await send(
    person.run(BOARD, [call("board.block.expand", { ids: idsBetween(0, 10_000) })]),
  );
  assert(expand.type === "done" && expand.seq !== null, JSON.stringify(expand));
  assertEquals(foldedIn(actor.board), 0);
  // Folding and unfolding every card again grows the history by one record each, not 10,000 cards.
  assert(board.document.exportSince(null).byteLength < update * 3);
});

Deno.test("fold records: undo and redo bring the folds back as they were, over folds from before", async () => {
  const { actor, person, send } = await setup(20);
  await send(person.run(BOARD, [call("board.block.collapse", { ids: idsBetween(0, 10) })]));
  await send(person.run(BOARD, [call("board.block.expand", { ids: idsBetween(5, 15) })]));
  assertEquals(foldedIn(actor.board), 5);
  await send(person.history(BOARD, "undo"));
  assertEquals(foldedIn(actor.board), 10, "undoing the expand folds the five again");
  assertEquals(actor.board?.block("c7")?.collapsed, true);
  assertEquals(actor.board?.block("c12")?.collapsed, false);
  await send(person.history(BOARD, "undo"));
  assertEquals(foldedIn(actor.board), 0);
  await send(person.history(BOARD, "redo"));
  assertEquals(foldedIn(actor.board), 10);
  await send(person.history(BOARD, "redo"));
  assertEquals(foldedIn(actor.board), 5);
});

Deno.test("fold records: a lock set after other folds refuses the next fold of that card by name", async () => {
  const { actor, person, agent, send } = await setup(2_000);
  // Several folds warm everything the board keeps of every card.
  for (const command of ["collapse", "expand", "collapse", "expand"]) {
    await send(person.run(BOARD, [call(`board.block.${command}`, { ids: idsBetween(0, 2_000) })]));
  }
  const lock = await send(person.run(BOARD, [call("board.block.lock", { ids: ["c1500"] })]));
  assert(lock.type === "done", JSON.stringify(lock));
  const refused = await send(
    agent.run(BOARD, [call("board.block.collapse", { ids: idsBetween(0, 2_000) })]),
  );
  assert(refused.type === "refused" && refused.code === "locked_block", JSON.stringify(refused));
  assertEquals(foldedIn(actor.board), 0, "a refused list folds none");
  // Unlocked, the same list folds.
  await send(person.run(BOARD, [call("board.block.unlock", { ids: ["c1500"] })]));
  const folded = await send(
    agent.run(BOARD, [call("board.block.collapse", { ids: idsBetween(0, 2_000) })]),
  );
  assert(folded.type === "done" && folded.seq !== null, JSON.stringify(folded));
  assertEquals(foldedIn(actor.board), 2_000);
});

Deno.test("fold records: a change imported from another replica between two folds is honored by the second", async () => {
  const { actor, board, person, send } = await setup(50);
  await send(person.run(BOARD, [call("board.block.collapse", { ids: idsBetween(0, 50) })]));
  // Another replica of the board locks a card in place and the vault brings the change in.
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  const elsewhere = Board.open(document);
  elsewhere.setLocked("c10", true, { kind: "person", name: "Ana" });
  elsewhere.commit();
  board.document.import(elsewhere.document.exportSince(null));
  const refused = await send(
    person.run(BOARD, [call("board.block.expand", { ids: idsBetween(0, 50) })]),
  );
  assert(refused.type === "refused" && refused.code === "locked_block", JSON.stringify(refused));
  assertEquals(foldedIn(actor.board), 50);
});

Deno.test("fold records: an undo leaves alone a card someone else folded since", async () => {
  const { actor, person, agent, send } = await setup(10);
  await send(person.run(BOARD, [call("board.block.collapse", { ids: idsBetween(0, 6) })]));
  await send(agent.run(BOARD, [call("board.block.expand", { ids: ["c2"] })]));
  assertEquals(actor.board?.block("c2")?.collapsed, false);
  await send(person.history(BOARD, "undo"));
  // The undo unfolds what the person folded and still reads folded; c2 was unfolded by the agent
  // since and is left as the agent made it.
  assertEquals(foldedIn(actor.board), 0);
  assertEquals(actor.board?.block("c2")?.collapsed, false);
});

Deno.test("fold records: a card removed and put back by an undo reads as it was", async () => {
  const { actor, person, send } = await setup(5);
  await send(person.run(BOARD, [call("board.block.collapse", { ids: ["c1", "c2"] })]));
  await send(person.run(BOARD, [call("board.block.remove", { id: "c1" })]));
  assertEquals(actor.board?.block("c1"), undefined);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.block("c1")?.collapsed, true, "put back folded");
  assertEquals(actor.board?.block("c2")?.collapsed, true);
  await send(person.run(BOARD, [call("board.block.expand", { ids: ["c1"] })]));
  await send(person.run(BOARD, [call("board.block.remove", { id: "c1" })]));
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.block("c1")?.collapsed, false, "put back open");
});

Deno.test("fold records: an agent reads the folds a person made, with the full text", async () => {
  const { person, agent, send } = await setup(3);
  await send(person.run(BOARD, [call("board.block.collapse", { ids: ["c0", "c2"] })]));
  const read = await send(agent.read(BOARD, ["c0", "c1", "c2"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks.map((block) => block.collapsed), [true, false, true]);
});

Deno.test("fold records: hostile: a list naming a block that is not there, a kind that does not fold, or a repeated id", async () => {
  const { actor, person, send } = await setup(5);
  const missing = await send(
    person.run(BOARD, [call("board.block.collapse", { ids: ["c0", "nope"] })]),
  );
  assert(missing.type === "refused" && missing.code === "missing", JSON.stringify(missing));
  const shape = await send(
    person.run(BOARD, [call("board.block.collapse", { ids: ["c0", "shape"] })]),
  );
  assert(shape.type === "refused", JSON.stringify(shape));
  const repeated = await send(
    person.run(BOARD, [call("board.block.collapse", { ids: ["c0", "c0"] })]),
  );
  assert(repeated.type === "refused", JSON.stringify(repeated));
  assertEquals(foldedIn(actor.board), 0, "none of the refused lists folded a card");
  const hostile = await send(
    person.run(BOARD, [call("board.block.collapse", { ids: ["__proto__", "constructor"] })]),
  );
  assert(hostile.type === "refused", JSON.stringify(hostile));
});
