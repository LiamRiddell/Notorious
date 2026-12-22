/**
 * @module
 * A dot vote through the board's actor (#1010, ADR-0243): the facilitator starts it, each writer
 * is sent only its own dots, ending it writes a count on each block as one change every writer
 * receives, and canceling writes nothing. Realistic: a person leaving, a facilitator who left, an
 * agent voting, a block removed mid-vote, a late joiner. Hostile: another writer's dots are never
 * in what a writer is sent, a flood of dots stops at the number given, and a client cannot write a
 * count itself. The vote's commands are stand-ins for the voting plugin's
 * (`voteStandIns.ts`).
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { type ServerMessage, type Writer } from "@notorious/protocol";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";
import { VOTE_REGISTRY } from "./voteStandIns.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board with sticky `a`, note `b` and image `i`, and Ana, Ben and an agent subscribed.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE, registry: VOTE_REGISTRY });
  // The board is committed before anyone subscribes.
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "b", kind: "note", x: 200, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "c", kind: "sticky", x: 400, y: 0, w: 100, h: 100 });
  board.commit();
  server.openBoard(BOARD, board);
  const writers: Writer[] = [
    { kind: "person", name: "Ana" },
    { kind: "person", name: "Ben" },
    { kind: "agent", name: "Scout" },
  ];
  // Each writer is on its own connection, hears every message, and builds a replica.
  const clients: CollaborationClient[] = [];
  const heard: ServerMessage[][] = [];
  const replicas: Board[] = [];
  for (const writer of writers) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const messages: ServerMessage[] = [];
    client.listen((message) => messages.push(message));
    heard.push(messages);
    const hello = client.hello(writer);
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    replicas.push(await subscribed);
    clients.push(client);
  }
  const step = async () => {
    await settle();
    clock.advance(20);
    await settle();
  };
  const [ana, ben, scout] = clients;
  assert(ana !== undefined && ben !== undefined && scout !== undefined);
  return { server, clock, ana, ben, scout, heard, replicas, step };
}

/**
 * Runs a vote command for `client` and answers the reply.
 */
async function vote(
  setUp: Awaited<ReturnType<typeof setup>>,
  client: CollaborationClient,
  command: string,
  input: unknown = {},
) {
  const reply = client.select(BOARD, `board.vote.${command}`, input);
  await setUp.step();
  return await reply;
}

Deno.test("dot vote: the facilitator starts, everyone is told, and nobody sees another's dots", async () => {
  const world = await setup();
  const { ana, ben, scout, server } = world;
  assert((await vote(world, ana, "start", { dots: 3 })).type === "selected");
  for (const client of [ana, ben, scout]) {
    const state = client.voteOf(BOARD);
    assert(state !== null);
    assertEquals(state.dots, 3);
    assertEquals(state.by, { kind: "person", name: "Ana" });
    assertEquals(state.mine, []);
  }
  assertEquals(ana.voteOf(BOARD)?.facilitator, true);
  assertEquals(ben.voteOf(BOARD)?.facilitator, false);
  assert((await vote(world, ben, "place", { id: "a" })).type === "selected");
  assert((await vote(world, ben, "place", { id: "a" })).type === "selected");
  assert((await vote(world, scout, "place", { id: "b" })).type === "selected");
  assertEquals(ben.voteOf(BOARD)?.mine, [{ block: "a", count: 2 }]);
  assertEquals(scout.voteOf(BOARD)?.mine, [{ block: "b", count: 1 }]);
  assertEquals(ana.voteOf(BOARD)?.mine, []);
  // Every message Ana was sent says nothing of what the others placed.
  const toAna = JSON.stringify(world.heard[0]?.filter((message) => message.type === "votes"));
  assert(!toAna.includes('"block":"a"') && !toAna.includes('"block":"b"'), toAna);
  server.close();
});

Deno.test("dot vote: ending writes each block's count as one change every writer receives", async () => {
  const world = await setup();
  const { ana, ben, scout, server } = world;
  await vote(world, ana, "start", { dots: 2 });
  await vote(world, ben, "place", { id: "a" });
  await vote(world, ana, "place", { id: "a" });
  await vote(world, scout, "place", { id: "b" });
  const ended = await vote(world, ana, "end");
  assert(ended.type === "selected");
  assertEquals(ended.note, "vote ended: 3 dots on 2 blocks");
  for (const client of [ana, ben, scout]) assertEquals(client.voteOf(BOARD), null);
  for (const board of world.replicas) {
    assertEquals(board.block("a")?.votes, 2);
    assertEquals(board.block("b")?.votes, 1);
    assertEquals(board.block("c")?.votes, undefined);
  }
  assertEquals(server.board(BOARD)?.board?.block("a")?.votes, 2);
  server.close();
});

Deno.test("dot vote: a second start is refused and starting again clears the old counts", async () => {
  const world = await setup();
  const { ana, ben, server } = world;
  await vote(world, ana, "start", { dots: 1 });
  const again = await vote(world, ben, "start", {});
  assert(again.type === "refused");
  assertEquals(again.code, "conflict");
  await vote(world, ben, "place", { id: "c" });
  await vote(world, ana, "end");
  assertEquals(server.board(BOARD)?.board?.block("c")?.votes, 1);
  await vote(world, ben, "start", { dots: 1 });
  assertEquals(server.board(BOARD)?.board?.block("c")?.votes, undefined);
  server.close();
});

Deno.test("dot vote: dots stop at the number given, taking one back frees it", async () => {
  const world = await setup();
  const { ana, ben, server } = world;
  await vote(world, ana, "start", { dots: 2 });
  assert((await vote(world, ben, "place", { id: "a" })).type === "selected");
  assert((await vote(world, ben, "place", { id: "b" })).type === "selected");
  const over = await vote(world, ben, "place", { id: "c" });
  assert(over.type === "refused");
  assertEquals(over.code, "conflict");
  assert((await vote(world, ben, "take", { id: "a" })).type === "selected");
  assert((await vote(world, ben, "place", { id: "c" })).type === "selected");
  const none = await vote(world, ben, "take", { id: "a" });
  assert(none.type === "refused");
  assertEquals(ben.voteOf(BOARD)?.done, 1);
  server.close();
});

Deno.test("dot vote: a flood of dots places no more than the dots given", async () => {
  const world = await setup();
  const { ana, ben, server } = world;
  await vote(world, ana, "start", { dots: 5 });
  const replies = Array.from(
    { length: 300 },
    () => ben.select(BOARD, "board.vote.place", { id: "a" }),
  );
  await world.step();
  const answers = await Promise.all(replies);
  assertEquals(answers.filter((answer) => answer.type === "selected").length, 5);
  assertEquals(ben.voteOf(BOARD)?.mine, [{ block: "a", count: 5 }]);
  server.close();
});

Deno.test("dot vote: only the facilitator ends it; once they leave, a person may", async () => {
  const world = await setup();
  const { ana, ben, scout, server } = world;
  await vote(world, ana, "start", {});
  await vote(world, ben, "place", { id: "a" });
  for (const command of ["end", "cancel"]) {
    const refused = await vote(world, ben, command);
    assert(refused.type === "refused");
    assertEquals(refused.code, "not_allowed");
  }
  ana.close();
  await world.step();
  const agent = await vote(world, scout, "end");
  assert(agent.type === "refused", "an agent cannot take over a vote");
  const taken = await vote(world, ben, "end");
  assert(taken.type === "selected");
  assertEquals(server.board(BOARD)?.board?.block("a")?.votes, 1);
  server.close();
});

Deno.test("dot vote: canceling writes nothing, and a vote with a removed block counts the rest", async () => {
  const world = await setup();
  const { ana, ben, server } = world;
  await vote(world, ana, "start", {});
  await vote(world, ben, "place", { id: "a" });
  assert((await vote(world, ana, "cancel")).type === "selected");
  assertEquals(server.board(BOARD)?.board?.block("a")?.votes, undefined);
  assertEquals(ben.voteOf(BOARD), null);
  await vote(world, ana, "start", {});
  await vote(world, ben, "place", { id: "a" });
  await vote(world, ben, "place", { id: "b" });
  const removed = ana.run(BOARD, [{ command: "board.block.remove", input: { id: "a" } }]);
  await world.step();
  await removed;
  const ended = await vote(world, ana, "end");
  assert(ended.type === "selected");
  assertEquals(ended.note, "vote ended: 1 dots on 1 blocks");
  server.close();
});

Deno.test("dot vote: a writer who joins late is told of the vote and gets dots", async () => {
  const world = await setup();
  const { ana, server } = world;
  await vote(world, ana, "start", { dots: 4 });
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const late = new CollaborationClient(clientEnd);
  const hello = late.hello({ kind: "person", name: "Late" });
  await world.step();
  await hello;
  const subscribed = late.subscribe(BOARD);
  await world.step();
  await subscribed;
  assertEquals(late.voteOf(BOARD)?.dots, 4);
  assert((await vote(world, late, "place", { id: "a" })).type === "selected");
  server.close();
});

Deno.test("dot vote: no vote means a refusal, and a writer is never told that none is open", async () => {
  const world = await setup();
  const { ben, server, heard } = world;
  const none = await vote(world, ben, "place", { id: "a" });
  assert(none.type === "refused");
  assertEquals(none.code, "missing");
  assert((await vote(world, ben, "end")).type === "refused");
  assertEquals(heard[1]?.filter((message) => message.type === "votes").length, 0);
  server.close();
});

Deno.test("dot vote: a client cannot write a count, and hostile ids are refused", async () => {
  const world = await setup();
  const { ana, ben, server } = world;
  await vote(world, ana, "start", {});
  await expectPrototypeUntouched(async () => {
    for (const word of [...PROTOTYPE_WORDS, "", "a b", "<script>", "x".repeat(100)]) {
      const refused = await vote(world, ben, "place", { id: word });
      assert(refused.type === "refused", word);
    }
  });
  const fake = ben.run(BOARD, [{
    command: "board.block.move",
    input: { id: "a", x: 0, y: 0, votes: 9 },
  }]);
  await world.step();
  assert((await fake).type === "refused");
  assertEquals(server.board(BOARD)?.board?.block("a")?.votes, undefined);
  server.close();
});

Deno.test("dot vote: an unknown board is refused", async () => {
  const world = await setup();
  const reply = world.ben.select("01JB8Q00000000000000000XYZ", "board.vote.start", {});
  await world.step();
  const answer = await reply;
  assert(answer.type === "refused");
  assertEquals(answer.code, "no_board");
  world.server.close();
});
