/**
 * @module
 * Collapsing and expanding through the board actor (#771, ADR-0159): a person collapses a list of
 * blocks as one change and one undo step, an agent reads them collapsed with their full text,
 * expanding is the collapse's inverse, a block already that way changes nothing, a block locked in
 * place or missing refuses the whole list by name, and the old one-block shape is refused before it
 * reaches the board. Hostile: a block named like an inherited property, and 10,000 blocks in one
 * command, which leaves `Object.prototype` untouched and the stored size of every block as it was.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present } from "#test-kit";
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
 * A server with a board of notes a, b, c and constructor, each holding text, a person and an agent
 * subscribed.
 */
async function setup() {
  // The server and its board, then a person and an agent who have said hello and subscribed.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const board = Board.create();
  for (const id of ["a", "b", "c", "constructor"]) {
    board.addBlock({ id, kind: "note", x: 0, y: 0, w: 320, h: 240, text: `Text of ${id}` });
  }
  // A text block, and one an older board stored folded, which no command folds now (#1506). An
  // image and a Mermaid diagram do not fold either; their kinds are their plugins' (ADR-0388,
  // ADR-0391).
  board.addBlock({ id: "pic", kind: "textBlock", x: 0, y: 0, w: 400, h: 300 });
  board.addBlock({ id: "old", kind: "textBlock", x: 0, y: 0, w: 400, h: 300, collapsed: true });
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

Deno.test("collapse: a list folds as one change, an agent reads it whole, one undo unfolds all", async () => {
  const { actor, person, agent, send } = await setup();
  const done = await send(
    person.run(BOARD, [call("board.block.collapse", { ids: ["a", "b", "c"] })]),
  );
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(["a", "b", "c"].map((id) => actor.board?.block(id)?.collapsed), [true, true, true]);
  const read = await send(agent.read(BOARD, ["a"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks[0]?.collapsed, true);
  assertEquals(read.blocks[0]?.text, "Text of a", "collapse never hides content from an agent");
  assertEquals(actor.board?.block("a")?.h, 240, "the stored size is untouched");
  await send(person.history(BOARD, "undo"));
  assertEquals(["a", "b", "c"].map((id) => actor.board?.block(id)?.collapsed), [
    false,
    false,
    false,
  ]);
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board?.block("b")?.collapsed, true, "one redo folds the list again");
});

Deno.test("collapse: expand is the inverse, and a block already that way changes nothing", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [call("board.block.collapse", { ids: ["a", "b"] })]));
  const expanded = await send(
    person.run(BOARD, [call("board.block.expand", { ids: ["a", "b"] })]),
  );
  assert(expanded.type === "done" && expanded.seq !== null, JSON.stringify(expanded));
  assertEquals(actor.board?.block("a")?.collapsed, false);
  const again = await send(person.run(BOARD, [call("board.block.expand", { ids: ["a", "c"] })]));
  assert(again.type === "done" && again.seq === null, JSON.stringify(again));
  await send(person.history(BOARD, "undo"));
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.block("a")?.collapsed, false, "undoing the expand folds, then unfolds");
});

Deno.test("collapse: a locked or missing block refuses the whole list by name", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [call("board.block.collapse", { ids: ["c"] })]));
  await send(person.run(BOARD, [call("board.block.lock", { ids: ["b", "c"] })]));
  const locked = await send(
    agent.run(BOARD, [call("board.block.collapse", { ids: ["a", "b"] })]),
  );
  assert(locked.type === "refused" && locked.code === "locked_block", JSON.stringify(locked));
  const expand = await send(agent.run(BOARD, [call("board.block.expand", { ids: ["a", "c"] })]));
  assert(expand.type === "refused" && expand.code === "locked_block", JSON.stringify(expand));
  const missing = await send(
    agent.run(BOARD, [call("board.block.collapse", { ids: ["a", "gone"] })]),
  );
  assert(missing.type === "refused" && missing.code === "missing", JSON.stringify(missing));
  assertEquals(actor.board?.block("a")?.collapsed, false, "a refused list changes none");
  assertEquals(actor.board?.block("c")?.collapsed, true, "a locked block stays as it was");
});

Deno.test("collapse: the old one-block shape, no ids and repeated ids are refused before the board", async () => {
  const { actor, agent, send } = await setup();
  const inputs: Record<string, unknown>[] = [
    { id: "a", collapsed: true },
    {},
    { ids: [] },
    { ids: ["a", "a"] },
    { ids: "a" },
    { ids: [1] },
    { ids: ["a"], extra: true },
  ];
  for (const input of inputs) {
    const refused = await send(agent.run(BOARD, [call("board.block.collapse", input)]));
    assert(refused.type === "refused", JSON.stringify(input));
  }
  assertEquals(actor.board?.block("a")?.collapsed, false);
});

Deno.test("collapse: hostile: a block named like an inherited property folds as any other", async () => {
  await expectPrototypeUntouched(async () => {
    const { actor, person, send } = await setup();
    const done = await send(
      person.run(BOARD, [call("board.block.collapse", { ids: ["constructor"] })]),
    );
    assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
    assertEquals(actor.board?.block("constructor")?.collapsed, true);
    await send(person.run(BOARD, [call("board.block.expand", { ids: ["constructor"] })]));
    assertEquals(actor.board?.block("constructor")?.collapsed, false);
  });
});

Deno.test("collapse: hostile: 10,001 ids are refused, 10,000 fold as one change", async () => {
  const { actor, person, send } = await setup();
  const ids = Array.from({ length: 10_001 }, (_, index) => `x${index}`);
  const over = await send(person.run(BOARD, [call("board.block.collapse", { ids })]));
  assert(over.type === "refused", JSON.stringify(over).slice(0, 200));
  assertEquals(actor.board?.block("a")?.collapsed, false);
});

Deno.test("collapse: a block that does not fold refuses the whole list with bad_block, for a person and an agent", async () => {
  const { actor, person, agent, send } = await setup();
  for (const client of [person, agent]) {
    const refused = await send(
      client.run(BOARD, [call("board.block.collapse", { ids: ["a", "pic", "b"] })]),
    );
    assert(refused.type === "refused" && refused.code === "bad_block", JSON.stringify(refused));
  }
  assertEquals(["a", "b", "pic"].map((id) => actor.board?.block(id)?.collapsed), [
    false,
    false,
    false,
  ]);
  // A note beside it folds on its own.
  const done = await send(person.run(BOARD, [call("board.block.collapse", { ids: ["a"] })]));
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
});

Deno.test("collapse: a text block an older board stored folded reads open, expands when asked, and the undo is safe", async () => {
  const { actor, person, agent, send } = await setup();
  assertEquals(actor.board?.block("old")?.collapsed, false, "it is drawn open");
  const read = await send(agent.read(BOARD, ["old"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks[0]?.collapsed, false);
  const expanded = await send(person.run(BOARD, [call("board.block.expand", { ids: ["old"] })]));
  assert(expanded.type === "done" && expanded.seq !== null, JSON.stringify(expanded));
  assertEquals(actor.board?.fieldOf("old", "collapsed"), false, "the stored fold is cleared");
  // Undoing it would fold a text block again, which no one may do: the expand takes no undo step,
  // and the undo is an honest "nothing to undo", never a crash or a fold.
  const undone = await send(person.history(BOARD, "undo"));
  assert(undone.type === "refused" && undone.code === "missing", JSON.stringify(undone));
  assertEquals(actor.board?.block("old")?.collapsed, false);
  assertEquals(actor.board?.block("a")?.collapsed, false);
});

Deno.test("collapse: hostile: the refusal names the kind, one text block among 10,000 refuses all, an unknown kind is missing", async () => {
  const { actor, person, send } = await setup();
  const refused = await send(person.run(BOARD, [call("board.block.collapse", { ids: ["pic"] })]));
  assert(refused.type === "refused" && refused.code === "bad_block", JSON.stringify(refused));
  assert(refused.message.includes("a text block does not fold"), refused.message);
  const ids = Array.from({ length: 10_000 }, (_, index) => `x${index}`);
  ids[5_000] = "pic";
  const many = await send(person.run(BOARD, [call("board.block.collapse", { ids })]));
  assert(many.type === "refused", JSON.stringify(many).slice(0, 200));
  assertEquals(actor.board?.block("pic")?.collapsed, false);
  // A block of a kind this build does not know is missing to it, never folded.
  const strange = await send(
    person.run(BOARD, [call("board.block.collapse", { ids: ["a", "constructor", "gone"] })]),
  );
  assert(strange.type === "refused" && strange.code === "missing", JSON.stringify(strange));
});

Deno.test("collapse: an undo after someone else folded one of the cards unfolds the rest and leaves that one", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [call("board.block.collapse", { ids: ["a", "b", "c"] })]));
  await send(agent.run(BOARD, [call("board.block.expand", { ids: ["b"] })]));
  await send(agent.run(BOARD, [call("board.block.collapse", { ids: ["b"] })]));
  // The agent put b back to what the collapse left it, so the undo may still unfold it.
  const undone = await send(person.history(BOARD, "undo"));
  assert(undone.type === "done", JSON.stringify(undone));
  assertEquals(["a", "c"].map((id) => actor.board?.block(id)?.collapsed), [false, false]);
  await send(person.history(BOARD, "redo"));
  assertEquals(["a", "b", "c"].map((id) => actor.board?.block(id)?.collapsed), [true, true, true]);
});

Deno.test("collapse: every card the command folds carries the writer's stamp once, and a card it leaves alone none", async () => {
  const { actor, person, send } = await setup();
  const done = await send(person.run(BOARD, [call("board.block.collapse", { ids: ["a", "b"] })]));
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  for (const id of ["a", "b"]) {
    assertEquals(actor.board?.block(id)?.edited?.name, "Sam", id);
    assertEquals(actor.board?.block(id)?.edited?.kind, "person", id);
  }
  assertEquals(actor.board?.block("c")?.edited, undefined, "a card nobody named is not stamped");
  // Collapsing what is already collapsed changes nothing, so it stamps nothing new.
  const before = actor.board?.block("a")?.edited;
  const again = await send(person.run(BOARD, [call("board.block.collapse", { ids: ["a"] })]));
  assert(again.type === "done" && again.seq === null, JSON.stringify(again));
  assertEquals(actor.board?.block("a")?.edited, before);
});
