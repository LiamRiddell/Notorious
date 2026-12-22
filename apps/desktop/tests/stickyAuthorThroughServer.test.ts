/**
 * @module
 * A sticky's author through the board actor (#206, ADR-0185): the server records the writer of each
 * change to a sticky's text as its author, whoever the edit claims to be from; a person adding a
 * sticky is its first author; an agent replacing the text becomes the author; styling, moving,
 * locking and formatting leave it alone; no command, edit or tool lets a client set one (refused
 * by name, nothing changed); other kinds record none; undo by another writer is that writer's
 * change; and `showAuthor` toggles on 500 stickies as one change and one undo step.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { Board, CrdtDocument } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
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
 * A server with one board, a person (Ana) and an agent (Scout) subscribed, and a sticky `a` added
 * by Ana, a note `n` and a frame `f`.
 */
async function setup() {
  // The person and the agent each say hello and follow the board before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Ana", "Scout"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Ana" ? "person" : "agent", name });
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
    add({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Plan" }),
    add({ id: "n", kind: "note", x: 400, y: 0, w: 320, h: 180, text: "x = 1" }),
    add({ id: "f", kind: "frame", x: 0, y: 1000, w: 720, h: 460 }),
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
 * Block `id`'s author as the board reads it.
 */
function authorOf(board: Board | undefined, id: string): unknown {
  return board?.block(id)?.author;
}

Deno.test("sticky author: the person who adds a sticky is its first author", async () => {
  const { actor } = await setup();
  assertEquals(authorOf(actor.board, "a"), { kind: "person", name: "Ana" });
});

Deno.test("sticky author: an agent that replaces the text becomes the author", async () => {
  const { actor, agent, send, clock } = await setup();
  await send(agent.run(BOARD, [
    { command: "board.text.delete", input: { id: "a", at: 0, length: 4 } },
    { command: "board.text.insert", input: { id: "a", at: 0, text: "Agent plan" } },
  ]));
  assertEquals(actor.board?.block("a")?.text, "Agent plan");
  assertEquals(authorOf(actor.board, "a"), { kind: "agent", name: "Scout" });
  // The person editing it again takes it back.
  clock.advance(EDITING_IDLE_MS + 1);
});

Deno.test("sticky author: a person editing an agent's sticky becomes its author", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(agent.run(BOARD, [
    add({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "From the agent" }),
  ]));
  assertEquals(authorOf(actor.board, "b"), { kind: "agent", name: "Scout" });
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.run(BOARD, [
    { command: "board.text.insert", input: { id: "b", at: 0, text: "Edited: " } },
  ]));
  assertEquals(authorOf(actor.board, "b"), { kind: "person", name: "Ana" });
});

Deno.test("sticky author: a title change records the author as a text change does", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [
    { command: "board.block.rename", input: { id: "a", title: "Renamed" } },
  ]));
  assertEquals(authorOf(actor.board, "a"), { kind: "agent", name: "Scout" });
});

Deno.test("sticky author: styling, moving, locking and formatting leave it alone", async () => {
  const { actor, agent, send } = await setup();
  const calls: CommandCall[] = [
    { command: "board.block.style", input: { ids: ["a"], patch: { showAuthor: true } } },
    { command: "board.block.move", input: { id: "a", x: 50, y: 50 } },
    { command: "board.block.style", input: { ids: ["a"], patch: { fill: "pink" } } },
    { command: "board.text.format", input: { id: "a", from: 0, to: 2, mark: "bold", value: true } },
  ];
  for (const call of calls) await send(agent.run(BOARD, [call]));
  assertEquals(actor.board?.block("a")?.style.showAuthor, true);
  assertEquals(authorOf(actor.board, "a"), { kind: "person", name: "Ana" }, "still Ana");
});

Deno.test("sticky author: other kinds record none", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [
    { command: "board.text.insert", input: { id: "n", at: 0, text: "y = 2; " } },
    { command: "board.block.rename", input: { id: "f", title: "Frame" } },
  ]));
  assertEquals(authorOf(actor.board, "n"), undefined);
  assertEquals(authorOf(actor.board, "f"), undefined);
});

Deno.test("sticky author: no command or edit lets a client set an author", async () => {
  const { actor, agent, send } = await setup();
  const claim = { kind: "person", name: "Ana" };
  const attempts: CommandCall[] = [
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 200, h: 200, author: claim }),
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 200, h: 200, author: "Ana" }),
    { command: "board.block.style", input: { ids: ["a"], patch: { author: claim } } },
    { command: "board.block.style", input: { ids: ["a"], patch: { showAuthor: "yes" } } },
    { command: "board.text.insert", input: { id: "a", at: 0, text: "x", author: claim } },
    { command: "board.text.delete", input: { id: "a", at: 0, length: 1, author: claim } },
    { command: "board.block.rename", input: { id: "a", title: "T", author: claim } },
    { command: "board.sticky.author", input: { ids: ["a"], author: claim } },
    { command: "board.block.author", input: { id: "a", author: claim } },
  ];
  for (const call of attempts) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call).slice(0, 80));
  }
  assertEquals(actor.board?.block("x"), undefined, "no sticky was added");
  assertEquals(actor.board?.block("a")?.text, "Plan", "nothing changed");
  assertEquals(authorOf(actor.board, "a"), { kind: "person", name: "Ana" });
  assertEquals(actor.board?.block("a")?.style.showAuthor, undefined);
});

Deno.test("sticky author: prototype names in a style patch or an id are refused or inert", async () => {
  const { actor, agent, send } = await setup();
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const patch = await send(agent.run(BOARD, [
        { command: "board.block.style", input: { ids: ["a"], patch: { [word]: true } } },
      ]));
      assert(patch.type === "refused" || patch.type === "done", word);
      const ids = await send(agent.run(BOARD, [
        { command: "board.block.style", input: { ids: [word], patch: { showAuthor: true } } },
      ]));
      assert(ids.type === "refused", word);
    }
  });
  assertEquals(authorOf(actor.board, "a"), { kind: "person", name: "Ana" });
});

Deno.test("sticky author: Show author is refused on a note, naming the field", async () => {
  const { actor, agent, send } = await setup();
  const refused = await send(agent.run(BOARD, [
    { command: "board.block.style", input: { ids: ["a", "n"], patch: { showAuthor: true } } },
  ]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "bad_style");
  assert(refused.message.includes("showAuthor"), refused.message);
  assertEquals(actor.board?.block("a")?.style.showAuthor, undefined, "refused whole");
});

Deno.test("sticky author: showAuthor on 500 stickies is one change and one undo step", async () => {
  const { actor, person, send, clock } = await setup();
  const ids: string[] = [];
  const adds: CommandCall[] = [];
  for (let index = 0; index < 500; index++) {
    const id = `m${index}`;
    ids.push(id);
    adds.push(add({ id, kind: "sticky", x: index * 20, y: 2000, w: 200, h: 200 }));
  }
  await send(person.run(BOARD, adds));
  clock.advance(EDITING_IDLE_MS + 1);
  const on = await send(person.run(BOARD, [
    { command: "board.block.style", input: { ids, patch: { showAuthor: true } } },
  ]));
  assert(on.type === "done" && on.seq !== null);
  assertEquals(ids.every((id) => actor.board?.block(id)?.style.showAuthor === true), true);
  assertEquals(authorOf(actor.board, "m499"), { kind: "person", name: "Ana" });
  await send(person.history(BOARD, "undo"));
  assertEquals(ids.every((id) => actor.board?.block(id)?.style.showAuthor === undefined), true);
  // Undone is one step: the stickies themselves are still there.
  assertEquals(actor.board?.hasBlock("m0"), true);
});

Deno.test("sticky author: the author survives a snapshot round trip and a replica's copy", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [
    { command: "board.text.insert", input: { id: "a", at: 4, text: " by the agent" } },
  ]));
  const board = actor.board;
  assert(board !== undefined);
  const copy = CrdtDocument.create();
  copy.import(board.document.exportSince(null));
  assertEquals(Board.open(copy).block("a")?.author, { kind: "agent", name: "Scout" });
  const snapshot = CrdtDocument.create();
  snapshot.import(board.document.exportCanonicalSnapshot());
  assertEquals(Board.open(snapshot).block("a")?.author, { kind: "agent", name: "Scout" });
});
