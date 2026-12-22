/**
 * @module
 * Block stamps through the board actor (#227, ADR-0226): the server records the writer and its own
 * clock as a block's `created` when it is added and as its `edited` on each later change, whoever
 * the edit claims to be from. One stamp per block per command; a reaction and a removal are not
 * changes; no command, edit or tool lets a client name a stamp (refused by name, nothing
 * changed); a snapshot round trip keeps both; and the stamps of 500 blocks changed in one command
 * are one change.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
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
 * A server with one board, a person (Ana) and an agent (Scout) subscribed, and a sticky `a` and a
 * note `n` added by Ana.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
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
  // A request is sent, the batch interval passes, and the answer is read.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  // The first blocks are made after this time, so every stamp is at or after it.
  const madeAt = clock.now();
  await send(person.run(BOARD, [
    add({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Plan" }),
    add({ id: "n", kind: "note", x: 400, y: 0, w: 320, h: 180, text: "x = 1" }),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock, madeAt };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * Block `id`'s stamp `which` as the board reads it.
 */
function stampOf(board: Board | undefined, id: string, which: "created" | "edited"): unknown {
  return board?.block(id)?.[which];
}

Deno.test("block stamps: an added block is created and edited by its writer, at the server's time", async () => {
  const { actor, madeAt } = await setup();
  for (const id of ["a", "n"]) {
    const created = stampOf(actor.board, id, "created");
    assert(typeof created === "object" && created !== null);
    assertEquals(
      { kind: Reflect.get(created, "kind"), name: Reflect.get(created, "name") },
      { kind: "person", name: "Ana" },
    );
    const at = Reflect.get(created, "at");
    assert(typeof at === "number" && at >= madeAt, `stamped ${at} after ${madeAt}`);
    assertEquals(stampOf(actor.board, id, "edited"), created);
  }
});

Deno.test("block stamps: a later change by an agent moves edited and leaves created", async () => {
  const { actor, agent, send, clock } = await setup();
  const created = stampOf(actor.board, "n", "created");
  clock.advance(60_000);
  await send(agent.run(BOARD, [
    { command: "board.block.move", input: { id: "n", x: 10, y: 10 } },
  ]));
  assertEquals(stampOf(actor.board, "n", "created"), created);
  const edited = stampOf(actor.board, "n", "edited");
  assert(typeof edited === "object" && edited !== null);
  assertEquals(Reflect.get(edited, "kind"), "agent");
  assertEquals(Reflect.get(edited, "name"), "Scout");
  const before = Reflect.get(created ?? {}, "at");
  assert(Number(Reflect.get(edited, "at")) >= Number(before) + 60_000, "the clock moved on");
});

Deno.test("block stamps: a block a command does not name keeps its stamps", async () => {
  const { actor, agent, send } = await setup();
  const before = stampOf(actor.board, "a", "edited");
  await send(agent.run(BOARD, [
    { command: "board.block.move", input: { id: "n", x: 1, y: 1 } },
  ]));
  assertEquals(stampOf(actor.board, "a", "edited"), before);
});

Deno.test("block stamps: a reaction is not an edit of the block", async () => {
  const { actor, agent, send, clock } = await setup();
  const before = stampOf(actor.board, "a", "edited");
  clock.advance(5_000);
  const reacted = await send(agent.run(BOARD, [
    { command: "board.block.react", input: { id: "a", emoji: "\u{1F44D}", on: true } },
  ]));
  assertEquals(reacted.type, "done");
  assertEquals(actor.board?.block("a")?.reactions?.length, 1, "the reaction was recorded");
  assertEquals(stampOf(actor.board, "a", "edited"), before);
});

Deno.test("block stamps: no command or edit lets a client name a stamp", async () => {
  const { actor, agent, send } = await setup();
  const claim = { kind: "person", name: "Ana", at: 1 };
  const attempts: CommandCall[] = [
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 200, h: 200, created: claim }),
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 200, h: 200, edited: claim }),
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 200, h: 200, created: "Ana" }),
    { command: "board.block.style", input: { ids: ["a"], patch: { edited: claim } } },
    { command: "board.block.move", input: { id: "a", x: 1, y: 1, edited: claim } },
    { command: "board.text.insert", input: { id: "a", at: 0, text: "x", created: claim } },
    { command: "board.block.rename", input: { id: "a", title: "T", edited: claim } },
  ];
  for (const call of attempts) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call).slice(0, 80));
  }
  assertEquals(actor.board?.block("x"), undefined, "no block was added");
  assertEquals(actor.board?.block("a")?.text, "Plan", "nothing changed");
  assertEquals(Reflect.get(stampOf(actor.board, "a", "created") ?? {}, "name"), "Ana");
});

Deno.test("block stamps: prototype names as ids or fields are refused or inert", async () => {
  const { agent, send } = await setup();
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const moved = await send(agent.run(BOARD, [
        { command: "board.block.move", input: { id: word, x: 1, y: 1 } },
      ]));
      assert(moved.type === "refused", word);
      const added = await send(agent.run(BOARD, [
        add({ id: "p", kind: "sticky", x: 0, y: 0, w: 200, h: 200, [word]: { at: 1 } }),
      ]));
      assert(added.type === "refused" || added.type === "done", word);
    }
  });
});

Deno.test("block stamps: a block added and removed in one command leaves nothing to stamp", async () => {
  const { actor, agent, send } = await setup();
  const outcome = await send(agent.run(BOARD, [
    add({ id: "t", kind: "sticky", x: 0, y: 0, w: 200, h: 200 }),
    { command: "board.block.remove", input: { id: "t" } },
  ]));
  assert(outcome.type === "done" || outcome.type === "refused");
  assertEquals(actor.board?.block("t"), undefined);
});

Deno.test("block stamps: both survive a snapshot round trip and a replica's copy", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [
    { command: "board.block.move", input: { id: "a", x: 7, y: 7 } },
  ]));
  const board = actor.board;
  assert(board !== undefined);
  const copy = CrdtDocument.create();
  copy.import(board.document.exportSince(null));
  const snapshot = CrdtDocument.create();
  snapshot.import(board.document.exportCanonicalSnapshot());
  for (const document of [copy, snapshot]) {
    const read = Board.open(document).block("a");
    assertEquals(read?.created, board.block("a")?.created);
    assertEquals(read?.edited, board.block("a")?.edited);
    assertEquals(read?.edited?.name, "Scout");
  }
});

Deno.test("block stamps: 500 blocks changed in one command each take one stamp", async () => {
  const { actor, person, send } = await setup();
  const blocks = Array.from(
    { length: 500 },
    (_, at) => add({ id: `m${at}`, kind: "sticky", x: at * 10, y: 3000, w: 200, h: 200 }),
  );
  await send(person.run(BOARD, blocks));
  const moves: CommandCall[] = blocks.map((_, at) => ({
    command: "board.block.move",
    input: { id: `m${at}`, x: at, y: 3500 },
  }));
  await send(person.run(BOARD, moves));
  for (let at = 0; at < 500; at += 99) {
    assertEquals(actor.board?.block(`m${at}`)?.edited?.name, "Ana");
    assertEquals(actor.board?.block(`m${at}`)?.created?.name, "Ana");
  }
});

Deno.test("block stamps: undoing a removal brings the block back with the stamps it had", async () => {
  const { actor, person, agent, send, clock } = await setup();
  // The agent changes the note, so its two stamps differ before the person removes it.
  clock.advance(30_000);
  await send(agent.run(BOARD, [
    { command: "board.block.move", input: { id: "n", x: 5, y: 5 } },
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  const created = stampOf(actor.board, "n", "created");
  const edited = stampOf(actor.board, "n", "edited");
  assertEquals(Reflect.get(edited ?? {}, "name"), "Scout");
  clock.advance(30_000);
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "n" } }]));
  assertEquals(actor.board?.block("n"), undefined);
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.history(BOARD, "undo"));
  assertEquals(stampOf(actor.board, "n", "created"), created);
  assertEquals(stampOf(actor.board, "n", "edited"), edited);
});

Deno.test("block stamps: an undo of a move leaves the stamps it found", async () => {
  const { actor, person, send, clock } = await setup();
  clock.advance(30_000);
  await send(person.run(BOARD, [
    { command: "board.block.move", input: { id: "a", x: 40, y: 40 } },
  ]));
  const edited = stampOf(actor.board, "a", "edited");
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.block("a")?.x, 0);
  assertEquals(stampOf(actor.board, "a", "edited"), edited);
});
