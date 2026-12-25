/**
 * @module
 * Run transactions on the board actor (ADR-0413, protocol 57): a Code Mode run's edits land on a
 * working copy that only its own reads see, and are committed as one change and one undo step, or
 * dropped with nothing applied. A run of 46 calls is one undo step; a run that fails halfway, is
 * dropped, or whose writer leaves applies nothing; another writer's change to a block the run
 * changes refuses the commit as stale; a lock in the way refuses the call; two sessions of one
 * agent run at once; and hostile ids are refused before the actor sees them.
 */
import { assert, assertEquals } from "@std/assert";
import { Board, boardVersion, CrdtDocument } from "@notorious/model";
import type { CommandCall, ServerMessage, Writer } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  TRANSACTION_IDLE_MS,
} from "../module.ts";
import { GROWTH_CHECK_EVERY, MAX_ENDED_IDS, RunTransactions } from "../src/boardTransaction.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000TXN";

/**
 * `board` as it opens once its history was thinned at its newest version (ADR-0064).
 */
function thinnedOf(board: Board): Board {
  const thinned = CrdtDocument.create();
  thinned.import(board.document.exportThinnedSnapshot(boardVersion(board.document)));
  return Board.open(thinned);
}

/**
 * A server with one board holding notes a and b, its history thinned when `thinned`, and
 * subscribed clients for a person and for two sessions of one agent.
 */
async function setup(thinned = false) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = Board.create();
  for (const id of ["a", "b"]) {
    board.addBlock({ id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  }
  board.commit();
  server.openBoard(BOARD, thinned ? thinnedOf(board) : board);
  const writers: Writer[] = [
    { kind: "person", name: "Sam" },
    { kind: "agent", name: "Rae" },
    { kind: "agent", name: "Rae" },
  ];
  const clients: CollaborationClient[] = [];
  for (const writer of writers) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello(writer);
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  // Sends a request, lets the batch go out, and lets every editing lock end.
  const send = async (request: Promise<ServerMessage>): Promise<ServerMessage> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    const reply = await request;
    clock.advance(EDITING_IDLE_MS + 1);
    await settle();
    return reply;
  };
  const [person, agent, second] = clients;
  assert(person !== undefined && agent !== undefined && second !== undefined);
  const actor = server.board(BOARD);
  assert(actor !== undefined);
  return { server, clock, actor, person, agent, second, send };
}

/**
 * Adds a note `id` at `x`.
 */
function addNote(id: string, x = 0): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 400, w: 160, h: 80, text: id } },
  };
}

/**
 * Moves block `id` to `x`.
 */
function move(id: string, x: number): CommandCall {
  return { command: "board.block.move", input: { id, x, y: 0 } };
}

/**
 * The code of a refusal, or the reply's type when it is not one.
 */
function codeOf(reply: ServerMessage): string {
  return reply.type === "refused" ? reply.code : reply.type;
}

/**
 * The change number a done reply carries.
 */
function seqOf(reply: ServerMessage): number | null {
  assert(reply.type === "done", JSON.stringify(reply));
  return reply.seq;
}

Deno.test("run transaction: 46 calls are seen only by the run, then one change and one undo step", async () => {
  const { server, actor, person, agent, send } = await setup();
  const before = actor.seq;
  for (let index = 0; index < 40; index++) {
    seqOf(await send(agent.runIn(BOARD, "run-1", [addNote(`n${index}`, index * 200)])));
  }
  for (let index = 0; index < 6; index++) {
    seqOf(await send(agent.runIn(BOARD, "run-1", [move("a", index * 10)])));
  }
  // Nobody else sees the run's edits, and the board made no change.
  assertEquals(actor.seq, before);
  assertEquals(actor.board.hasBlock("n0"), false);
  assertEquals(person.replica(BOARD)?.hasBlock("n0"), false);
  // The run reads its own writes.
  const own = await send(agent.readIn(BOARD, "run-1", ["n39", "a"]));
  assert(own.type === "blocks");
  assertEquals(own.blocks.map((block) => block.id), ["n39", "a"]);
  assertEquals(own.blocks[1]?.x, 50);
  // A read outside the run sees the board as it is.
  const outside = await send(agent.read(BOARD, ["n39"]));
  assert(outside.type === "blocks");
  assertEquals(outside.blocks.length, 0);
  const committed = await send(agent.transaction(BOARD, "run-1", "commit", "grid of 40"));
  assertEquals(seqOf(committed), before + 1);
  assertEquals(actor.board.hasBlock("n39"), true);
  assertEquals(person.replica(BOARD)?.hasBlock("n39"), true);
  // One undo takes the whole run back; there is no second step.
  seqOf(await send(agent.history(BOARD, "undo")));
  assertEquals(actor.board.hasBlock("n0"), false);
  assertEquals(actor.board.block("a")?.x, 0);
  assertEquals(codeOf(await send(agent.history(BOARD, "undo"))), "missing");
  server.close();
});

Deno.test("run transaction: a call refused halfway leaves the copy as it was, and a drop applies nothing", async () => {
  const { server, actor, agent, send } = await setup();
  const before = actor.seq;
  seqOf(await send(agent.runIn(BOARD, "run-2", [addNote("x1")])));
  // A move of a block that does not exist is refused, and so is the whole call it was part of.
  const refused = await send(agent.runIn(BOARD, "run-2", [addNote("x2"), move("nope", 1)]));
  assertEquals(codeOf(refused), "missing");
  const read = await send(agent.readIn(BOARD, "run-2", ["x1", "x2"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks.map((block) => block.id), ["x1"]);
  seqOf(await send(agent.transaction(BOARD, "run-2", "drop")));
  assertEquals(actor.seq, before);
  assertEquals(actor.board.hasBlock("x1"), false);
  // A dropped run cannot be committed after, and dropping it again is done.
  assertEquals(codeOf(await send(agent.transaction(BOARD, "run-2", "commit"))), "missing");
  seqOf(await send(agent.transaction(BOARD, "run-2", "drop")));
  server.close();
});

Deno.test("run transaction: a run on a board with thinned history is one change and one undo step (#4389)", async () => {
  const { server, actor, person, agent, send } = await setup(true);
  const before = actor.seq;
  seqOf(await send(agent.runIn(BOARD, "run-t", [addNote("n1"), move("a", 50)])));
  seqOf(await send(agent.runIn(BOARD, "run-t", [addNote("n2", 200)])));
  assertEquals(actor.seq, before);
  assertEquals(actor.board.hasBlock("n1"), false);
  assertEquals(seqOf(await send(agent.transaction(BOARD, "run-t", "commit"))), before + 1);
  for (const board of [actor.board, person.replica(BOARD)]) {
    assertEquals(board?.blockIds().toSorted(), ["a", "b", "n1", "n2"]);
    assertEquals(board?.block("a")?.x, 50);
  }
  seqOf(await send(agent.history(BOARD, "undo")));
  assertEquals(actor.board.blockIds().toSorted(), ["a", "b"]);
  assertEquals(actor.board.block("a")?.x, 0);
  assertEquals(codeOf(await send(agent.history(BOARD, "undo"))), "missing");
  server.close();
});

Deno.test("run transaction: a refused call and a drop leave a board with thinned history as it was (#4389)", async () => {
  const { server, actor, agent, send } = await setup(true);
  const before = actor.board.document.version();
  const refused = await send(agent.runIn(BOARD, "run-t", [addNote("x1"), move("nope", 1)]));
  assertEquals(codeOf(refused), "missing");
  seqOf(await send(agent.runIn(BOARD, "run-t", [addNote("x2")])));
  const read = await send(agent.readIn(BOARD, "run-t", ["a", "x1", "x2"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks.map((block) => block.id), ["a", "x2"]);
  seqOf(await send(agent.transaction(BOARD, "run-t", "drop")));
  assertEquals(actor.board.document.version(), before);
  server.close();
});

Deno.test("run transaction: a writer leaving mid-run applies nothing", async () => {
  const { server, actor, agent, send } = await setup();
  const before = actor.seq;
  seqOf(await send(agent.runIn(BOARD, "run-3", [addNote("gone")])));
  agent.close("the agent disconnected");
  await settle();
  assertEquals(actor.seq, before);
  assertEquals(actor.board.hasBlock("gone"), false);
  server.close();
});

Deno.test("run transaction: a run left open past its idle time is dropped", async () => {
  const { server, clock, actor, agent, send } = await setup();
  seqOf(await send(agent.runIn(BOARD, "run-4", [addNote("late")])));
  clock.advance(TRANSACTION_IDLE_MS + 1_000);
  await settle();
  assertEquals(codeOf(await send(agent.transaction(BOARD, "run-4", "commit"))), "missing");
  assertEquals(actor.board.hasBlock("late"), false);
  server.close();
});

Deno.test("run transaction: another writer's change to a block the run changes refuses the commit as stale", async () => {
  const { server, actor, person, agent, send } = await setup();
  seqOf(await send(agent.runIn(BOARD, "run-5", [move("a", 500), addNote("kept")])));
  const theirs = seqOf(await send(person.run(BOARD, [move("a", 7)])));
  const reply = await send(agent.transaction(BOARD, "run-5", "commit"));
  assert(reply.type === "refused");
  assertEquals(reply.code, "stale");
  assertEquals(reply.seq, theirs);
  // Nothing of the run applied: the person's move stands, and the run's note was never added.
  assertEquals(actor.board.block("a")?.x, 7);
  assertEquals(actor.board.hasBlock("kept"), false);
  server.close();
});

Deno.test("run transaction: a change to a block the run does not touch is no reason", async () => {
  const { server, actor, person, agent, send } = await setup();
  seqOf(await send(agent.runIn(BOARD, "run-6", [move("a", 500)])));
  seqOf(await send(person.run(BOARD, [move("b", 9)])));
  const committed = seqOf(await send(agent.transaction(BOARD, "run-6", "commit")));
  assertEquals(committed, actor.seq);
  assertEquals(actor.board.block("a")?.x, 500);
  assertEquals(actor.board.block("b")?.x, 9);
  server.close();
});

Deno.test("run transaction: a lock another writer holds refuses the call, not the run", async () => {
  const { server, person, agent, send } = await setup();
  seqOf(await send(person.lock(BOARD, ["a"])));
  assertEquals(codeOf(await send(agent.runIn(BOARD, "run-7", [move("a", 1)]))), "locked");
  seqOf(await send(agent.runIn(BOARD, "run-7", [move("b", 1)])));
  seqOf(await send(agent.transaction(BOARD, "run-7", "commit")));
  server.close();
});

Deno.test("run transaction: two sessions of one agent run at once, each one change", async () => {
  const { server, actor, agent, second, send } = await setup();
  seqOf(await send(agent.runIn(BOARD, "run-8", [addNote("one")])));
  seqOf(await send(second.runIn(BOARD, "run-8", [addNote("two")])));
  // Each session reads its own run only.
  const mine = await send(agent.readIn(BOARD, "run-8", ["one", "two"]));
  assert(mine.type === "blocks");
  assertEquals(mine.blocks.map((block) => block.id), ["one"]);
  const first = seqOf(await send(agent.transaction(BOARD, "run-8", "commit")));
  const next = seqOf(await send(second.transaction(BOARD, "run-8", "commit")));
  assert(first !== null && next === first + 1);
  assertEquals(actor.board.hasBlock("one") && actor.board.hasBlock("two"), true);
  // Undoing one session's run leaves the other's.
  seqOf(await send(second.history(BOARD, "undo")));
  assertEquals([actor.board.hasBlock("one"), actor.board.hasBlock("two")], [true, false]);
  server.close();
});

Deno.test("run transaction: one run at a time a writer; a second is refused as a conflict", async () => {
  const { server, agent, send } = await setup();
  seqOf(await send(agent.runIn(BOARD, "run-9", [addNote("p")])));
  assertEquals(codeOf(await send(agent.runIn(BOARD, "run-10", [addNote("q")]))), "conflict");
  assertEquals(codeOf(await send(agent.readIn(BOARD, "run-10", null))), "conflict");
  seqOf(await send(agent.transaction(BOARD, "run-9", "drop")));
  seqOf(await send(agent.runIn(BOARD, "run-10", [addNote("q")])));
  server.close();
});

Deno.test("run transaction: a preview answers the difference and applies nothing", async () => {
  const { server, actor, agent, send } = await setup();
  const before = actor.seq;
  const calls: CommandCall[] = [
    addNote("new"),
    move("a", 40),
    { command: "board.block.remove", input: { id: "b" } },
  ];
  seqOf(await send(agent.runIn(BOARD, "run-11", calls)));
  const preview = await send(agent.transaction(BOARD, "run-11", "preview"));
  assert(preview.type === "done" && preview.difference !== undefined, JSON.stringify(preview));
  assertEquals(preview.seq, null);
  assertEquals(preview.difference.added, ["new"]);
  assertEquals(preview.difference.changed, ["a"]);
  assertEquals(preview.difference.removed, ["b"]);
  assert(preview.difference.edits >= 3);
  assertEquals(actor.seq, before);
  assertEquals(actor.board.hasBlock("b"), true);
  // The preview kept the run open: it can still be committed.
  seqOf(await send(agent.transaction(BOARD, "run-11", "commit")));
  assertEquals(actor.board.hasBlock("b"), false);
  server.close();
});

Deno.test("run transaction: a run that writes nothing commits as no change", async () => {
  const { server, actor, agent, send } = await setup();
  const before = actor.seq;
  const read = await send(agent.readIn(BOARD, "run-12", ["a"]));
  assert(read.type === "blocks");
  assertEquals(seqOf(await send(agent.transaction(BOARD, "run-12", "commit"))), null);
  assertEquals(actor.seq, before);
  assertEquals(codeOf(await send(agent.history(BOARD, "undo"))), "missing");
  server.close();
});

Deno.test("run transaction: hostile ids are refused before the actor sees them", async () => {
  const { server, actor, agent, send } = await setup();
  for (const id of ["__proto__", "constructor ", "a/b", "", "ｒｕｎ"]) {
    assertEquals(codeOf(await send(agent.runIn(BOARD, id, [addNote("h")]))), "invalid", id);
  }
  // An id past 64 characters is refused as too large, with nothing opened.
  const long = agent.runIn(BOARD, "x".repeat(65), [addNote("h")]);
  assertEquals(codeOf(await send(long)), "too_large");
  assertEquals(actor.board.hasBlock("h"), false);
  // A script-shaped note is only text in the change's message.
  seqOf(await send(agent.runIn(BOARD, "run-13", [addNote("h")])));
  seqOf(await send(agent.transaction(BOARD, "run-13", "commit", "<script>alert(1)</script>")));
  assertEquals(actor.board.hasBlock("h"), true);
  server.close();
});

Deno.test("run transactions: the id of an ended transaction opens no new one", () => {
  const open = new RunTransactions();
  const made = open.of("s1", "run-1", 0, 0);
  assert(made !== null);
  open.end("s1");
  // A call that names the run once it ended is refused, whatever the writer's next run is.
  assertEquals(open.of("s1", "run-1", 5, 1), null);
  const next = open.of("s1", "run-2", 5, 1);
  assert(next !== null);
  // Another writer's run of the same name is its own.
  assert(open.of("s2", "run-1", 0, 1) !== null);
  // A writer that left, or the actor closing, forgets what it refused.
  open.end("s1", true);
  assert(open.of("s1", "run-1", 6, 2) !== null);
  open.end(null);
  assert(open.of("s1", "run-1", 7, 3) !== null);
});

Deno.test("run transactions: an idle transaction swept is remembered as ended, and only the last ids are kept", () => {
  const open = new RunTransactions();
  assert(open.of("s1", "idle", 0, 0) !== null);
  open.sweep(TRANSACTION_IDLE_MS + 1);
  assertEquals(open.of("s1", "idle", 1, TRANSACTION_IDLE_MS + 2), null);
  // Past MAX_ENDED_IDS the oldest id is forgotten: memory per writer is bounded.
  for (let index = 0; index < MAX_ENDED_IDS + 1; index++) {
    assert(open.of("s3", `run-${index}`, 0, 0) !== null);
    open.end("s3");
  }
  assert(open.of("s3", "run-0", 0, 0) !== null);
  open.end("s3");
  assertEquals(open.of("s3", `run-${MAX_ENDED_IDS}`, 0, 0), null);
  // Hostile names are plain keys.
  for (const word of ["__proto__", "constructor", "toString", ""]) {
    assert(open.of("s4", word, 0, 0) !== null, word);
    open.end("s4");
    assertEquals(open.of("s4", word, 0, 1), null, word);
  }
});

Deno.test("run transaction: a read opens it, so a change after the read refuses a commit written from it", async () => {
  const { server, actor, person, agent, send } = await setup();
  // The run reads block a, a person moves it, and only then does the run write (security review M6).
  const read = await send(agent.readIn(BOARD, "run-9", ["a"]));
  assert(read.type === "blocks");
  const theirs = seqOf(await send(person.run(BOARD, [move("a", 7)])));
  seqOf(await send(agent.runIn(BOARD, "run-9", [move("a", 500)])));
  const reply = await send(agent.transaction(BOARD, "run-9", "commit"));
  assert(reply.type === "refused");
  assertEquals(reply.code, "stale");
  assertEquals(reply.seq, theirs);
  assertEquals(actor.board.block("a")?.x, 7);
  // A read that was only a read leaves nothing open once it is dropped, and the next run opens.
  assertEquals(codeOf(await send(agent.readIn(BOARD, "run-10", ["b"]))), "blocks");
  assertEquals(codeOf(await send(agent.transaction(BOARD, "run-10", "drop"))), "done");
  assertEquals(codeOf(await send(agent.readIn(BOARD, "run-11", ["b"]))), "blocks");
  server.close();
});

Deno.test("run transaction: a run that grows its copy past MAX_RUN_BYTES is refused further calls and cannot commit", async () => {
  const { server, actor, agent, send } = await setup();
  const before = actor.seq;
  // Calls of 25 notes of 100,000 characters each (the most an edit's text holds): past the 32 MB
  // the copy may grow by after 16 calls, which is when it is measured.
  const text = "x".repeat(100_000);
  const big = (id: string): CommandCall => ({
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 400, w: 160, h: 80, text } },
  });
  const codes: string[] = [];
  for (let index = 0; index < 20; index++) {
    const adds = Array.from({ length: 25 }, (_, part) => big(`big${index}-${part}`));
    codes.push(codeOf(await send(agent.runIn(BOARD, "run-big", adds))));
  }
  // The first calls apply; once the measure sees the growth, every call after is `too_large`.
  assertEquals(codes[0], "done");
  assertEquals(codes.at(-1), "too_large");
  assert(codes.indexOf("too_large") >= GROWTH_CHECK_EVERY, codes.join());
  const commit = await send(agent.transaction(BOARD, "run-big", "commit"));
  assert(commit.type === "refused");
  assertEquals(commit.code, "too_large");
  assertEquals(actor.seq, before);
  assertEquals(actor.board.hasBlock("big0"), false);
  server.close();
});
