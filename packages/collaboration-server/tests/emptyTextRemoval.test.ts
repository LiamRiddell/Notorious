/**
 * @module
 * A text block left empty is removed as its edit ends, in the edit's undo step (#172), through
 * the board actor with two people: a block added for the edit leaves no step at all; an existing
 * block cleared and left comes back with its old text on one undo; text someone else typed into
 * it first keeps it; and a removal outside an edit, or one that cannot cancel, keeps its step.
 * The history's own rule is tested on WriterHistory too.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation, CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  WriterHistory,
} from "../module.ts";
import { removedBlocksOf } from "../src/history.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board and Ana and Cy subscribed to it.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  // Ana and Cy, each connected and subscribed before anything is sent.
  const clients: CollaborationClient[] = [];
  for (const name of ["Ana", "Cy"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: "person", name });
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
    const reply = await request;
    clock.advance(EDITING_IDLE_MS + 1);
    await settle();
    return reply;
  };
  const ana = present(clients[0], "Ana");
  const cy = present(clients[1], "Cy");
  // Ana's undo depth, read from a redo refused with nothing to redo.
  const depth = async () => {
    const reply = await send(ana.history(BOARD, "redo"));
    return reply.type === "refused" ? reply.history : undefined;
  };
  return { actor, ana, cy, send, depth };
}

/**
 * Adds text block `id` holding `text`.
 */
function addText(id: string, text = ""): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "textBlock", x: 0, y: 0, w: 200, h: 40, text } },
  };
}

/**
 * Inserts text into a block's body.
 */
function insert(id: string, at: number, text: string): CommandCall {
  return { command: "board.text.insert", input: { id, at, text } };
}

/**
 * Deletes a run of a block's body.
 */
function remove(id: string, at: number, length: number): CommandCall {
  return { command: "board.text.delete", input: { id, at, length } };
}

/**
 * What an edit sends as it ends with its block empty.
 */
function removeIfBlank(id: string): CommandCall {
  return { command: "board.block.remove", input: { id, onlyIfBlank: true } };
}

Deno.test("empty text: a block added and left without typing leaves no step", async () => {
  const { actor, ana, send, depth } = await setup();
  await send(ana.run(BOARD, [addText("t1")]));
  const removed = await send(ana.run(BOARD, [removeIfBlank("t1")], null, "e-1"));
  assertEquals(removed.type === "done" ? removed.history : undefined, { undo: 0, redo: 0 });
  assertEquals(actor.board.hasBlock("t1"), false);
  assertEquals(await depth(), { undo: 0, redo: 0 });
});

Deno.test("empty text: a block added, typed in and cleared leaves no step", async () => {
  const { actor, ana, send, depth } = await setup();
  await send(ana.run(BOARD, [addText("t1")]));
  await send(ana.run(BOARD, [insert("t1", 0, "hi")], null, "e-1"));
  await send(ana.run(BOARD, [remove("t1", 0, 2)], null, "e-1"));
  await send(ana.run(BOARD, [removeIfBlank("t1")], null, "e-1"));
  assertEquals(actor.board.hasBlock("t1"), false);
  assertEquals(await depth(), { undo: 0, redo: 0 });
});

Deno.test("empty text: earlier steps stay when a new block cancels out", async () => {
  const { actor, ana, send, depth } = await setup();
  await send(ana.run(BOARD, [addText("keep", "kept")]));
  await send(ana.run(BOARD, [addText("t1")]));
  await send(ana.run(BOARD, [removeIfBlank("t1")], null, "e-1"));
  assertEquals(await depth(), { undo: 1, redo: 0, undoLabel: "Add a block" });
  await send(ana.history(BOARD, "undo"));
  assertEquals(actor.board.hasBlock("keep"), false, "the next undo reaches the earlier step");
});

Deno.test("empty text: an existing block cleared and left comes back on one undo", async () => {
  const { actor, ana, send, depth } = await setup();
  await send(ana.run(BOARD, [addText("t1", "hello")]));
  await send(ana.run(BOARD, [addText("other")]));
  await send(ana.run(BOARD, [remove("t1", 0, 5)], null, "e-2"));
  await send(ana.run(BOARD, [removeIfBlank("t1")], null, "e-2"));
  assertEquals(actor.board.hasBlock("t1"), false);
  assertEquals(
    await depth(),
    { undo: 3, redo: 0, undoLabel: "Delete text" },
    "the edit and its removal are one step",
  );
  await send(ana.history(BOARD, "undo"));
  assertEquals(actor.board.block("t1")?.text, "hello", "back with its old text");
  await send(ana.history(BOARD, "redo"));
  assertEquals(actor.board.hasBlock("t1"), false, "redo removes it again");
});

Deno.test("empty text: text someone else typed in first keeps the block", async () => {
  const { actor, ana, cy, send } = await setup();
  await send(ana.run(BOARD, [addText("t1")]));
  await send(cy.run(BOARD, [insert("t1", 0, "mine")]));
  const reply = await send(ana.run(BOARD, [removeIfBlank("t1")], null, "e-1"));
  assertEquals(reply.type === "done" ? reply.seq : "refused", null, "no change, no step");
  assertEquals(actor.board.block("t1")?.text, "mine");
});

Deno.test("empty text: a removal outside an edit keeps its own step", async () => {
  const { actor, ana, send, depth } = await setup();
  await send(ana.run(BOARD, [addText("t1")]));
  await send(ana.run(BOARD, [removeIfBlank("t1")]));
  assertEquals(await depth(), { undo: 2, redo: 0, undoLabel: "Remove a block" });
  await send(ana.history(BOARD, "undo"));
  assertEquals(actor.board.hasBlock("t1"), true);
});

Deno.test("empty text: a block someone else added is removed in its own step", async () => {
  const { actor, ana, cy, send, depth } = await setup();
  await send(cy.run(BOARD, [addText("t1")]));
  await send(ana.run(BOARD, [removeIfBlank("t1")], null, "e-1"));
  assertEquals(await depth(), { undo: 1, redo: 0, undoLabel: "Remove a block" });
  await send(ana.history(BOARD, "undo"));
  assertEquals(actor.board.hasBlock("t1"), true);
});

Deno.test("empty text: hostile: prototype ids cancel out like any other", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      const { actor, ana, send, depth } = await setup();
      await send(ana.run(BOARD, [addText(word)]));
      await send(ana.run(BOARD, [removeIfBlank(word)], null, "e-1"));
      assertEquals(actor.board.hasBlock(word), false, word);
      assertEquals(await depth(), { undo: 0, redo: 0 }, word);
    }
  });
});

/**
 * The undo edits of a change that removed text block `id`.
 */
function putBack(id: string): BoardOperation[] {
  return [{ action: "add", block: { id, kind: "textBlock", x: 0, y: 0, w: 1, h: 1, text: "" } }];
}

Deno.test("writer history: a group's removal cancels the entries about the block it added", () => {
  const history = new WriterHistory();
  history.record([{ action: "remove", id: "t1" }]);
  history.record([{ action: "delete", id: "t1", at: 0, length: 2 }], "e-1");
  history.record([{ action: "move", id: "t1", x: 0, y: 0 }]);
  history.record(putBack("t1"), "e-1");
  assertEquals(history.sizes, { undo: 0, redo: 0 });
});

Deno.test("writer history: an entry about another block keeps the chain", () => {
  const history = new WriterHistory();
  history.record([{ action: "remove", id: "t1" }]);
  history.record([{ action: "move", id: "other", x: 0, y: 0 }]);
  history.record(putBack("t1"), "e-1");
  assertEquals(history.sizes, { undo: 3, redo: 0 });
});

Deno.test("writer history: a connector edit alone breaks the chain", () => {
  const history = new WriterHistory();
  history.record([{ action: "remove", id: "t1" }]);
  history.record([{ action: "disconnect", id: "c1" }]);
  history.record(putBack("t1"), "e-1");
  assertEquals(history.sizes.undo, 3);
});

Deno.test("writer history: a removal merges into the open edit of the same block, then closes", () => {
  const history = new WriterHistory();
  history.record([{ action: "move", id: "other", x: 0, y: 0 }]);
  history.record([{ action: "insert", id: "t1", at: 0, text: "hello" }], "e-1");
  history.record(putBack("t1"), "e-1");
  assertEquals(history.sizes.undo, 2);
  history.record([{ action: "insert", id: "t1", at: 0, text: "x" }], "e-1");
  assertEquals(history.sizes.undo, 3, "nothing merges after the removal");
});

Deno.test("writer history: a cancel clears redo like any new change", () => {
  const history = new WriterHistory();
  history.record([{ action: "move", id: "a", x: 0, y: 0 }]);
  history.take("undo");
  history.stepped("undo", [{ action: "move", id: "a", x: 1, y: 1 }]);
  history.record([{ action: "remove", id: "t1" }]);
  history.record(putBack("t1"), "e-1");
  assertEquals(history.sizes, { undo: 0, redo: 0 });
});

Deno.test("writer history: only removals read as removed blocks", () => {
  assertEquals(removedBlocksOf(putBack("t1")), new Set(["t1"]));
  assertEquals(
    removedBlocksOf([...putBack("t1"), { action: "connect", id: "c", from: "t1", to: "b" }]),
    new Set(["t1"]),
  );
  assertEquals(removedBlocksOf([]), null);
  assertEquals(removedBlocksOf([...putBack("t1"), { action: "move", id: "t1", x: 0, y: 0 }]), null);
});
