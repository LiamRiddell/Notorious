/**
 * @module
 * Each committed change reaches the activity stream with its thread (#262): a hello names the
 * thread a connection's changes belong to, the board actor writes it into the change's commit
 * message and reports every change of a batch, with who made it, its note and the blocks it
 * touched, once the batch goes out; a person's edits name no thread.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader } from "@notorious/model";
import {
  type ActivityChange,
  COLLABORATION_PROTOCOL_VERSION,
  type CommandCall,
  parseClientMessage,
} from "@notorious/protocol";
import {
  ACTIVITY_MESSAGE,
  activityMessage,
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
  MAX_ACTIVITY_CHANGES,
  readCommitMessage,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board whose reported changes are kept, and a way to connect writers.
 */
function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const reported: ActivityChange[][] = [];
  const actor = server.openBoard(BOARD, Board.create(), undefined, (changes) => {
    reported.push([...changes]);
  });
  // Connects a writer, in `thread` when given, and subscribes it to the board.
  const connect = async (kind: "person" | "agent", name: string, thread?: string) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name }, thread ?? null);
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    return client;
  };
  // Sends a request, lets the batch go out, and answers the reply.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  // Lets the batch still waiting go out, so its changes are reported.
  const drain = async () => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
  };
  return { actor, reported, connect, send, drain, clock };
}

/**
 * A call that adds a note.
 */
function note(id: string, text = ""): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text } },
  };
}

Deno.test("activity: an agent's change carries its thread, its note and the blocks it touched", async () => {
  const { actor, reported, connect, send, drain } = setup();
  const agent = await connect("agent", "Planner", "thread-1");
  const person = await connect("person", "Sam");
  await send(agent.run(BOARD, [note("a"), note("b")], "Lay out the plan"));
  await send(person.run(BOARD, [note("c")]));
  await drain();
  const changes = reported.flat();
  assertEquals(changes.map((change) => [change.author?.name, change.thread, change.note]), [
    ["Planner", "thread-1", "Lay out the plan"],
    ["Sam", null, null],
  ]);
  assertEquals(changes[0]?.blocks, ["a", "b"]);
  assertEquals([changes[0]?.blockCount, changes[0]?.board, changes[0]?.seq], [2, BOARD, 1]);
  // The commit message keeps the thread for history; a person's names none, as before.
  const reader = BoardHistoryReader.open(actor.board.document.exportSnapshot());
  const messages: (string | null)[] = [];
  while (!reader.done) messages.push(...reader.read(100).map((change) => change.message));
  reader.free();
  assertEquals(messages.map((message) => readCommitMessage(message).thread).slice(-2), [
    "thread-1",
    null,
  ]);
  assert(messages.every((message) =>
    !String(message).includes('"thread"') ||
    String(message).includes('"thread":"thread-1"')
  ));
});

Deno.test("activity: one batch is reported once, after it goes out, oldest first", async () => {
  const { reported, connect, send, drain } = setup();
  const agents = await Promise.all(
    ["A", "B", "C"].map((name) => connect("agent", name, `t-${name}`)),
  );
  // Three writers commit in the same batch window, so one report holds all three.
  const runs = agents.map((agent, index) => agent.run(BOARD, [note(`n${index}`)]));
  await send(Promise.all(runs));
  await drain();
  assertEquals(reported.length, 1);
  assertEquals(reported[0]?.map((change) => change.thread), ["t-A", "t-B", "t-C"]);
  assertEquals(reported[0]?.map((change) => change.seq), [1, 2, 3]);
});

Deno.test("activity: undo and redo are reported as changes, with the step as their note", async () => {
  const { reported, connect, send, drain } = setup();
  const agent = await connect("agent", "Planner", "t1");
  await send(agent.run(BOARD, [note("a")]));
  await send(agent.history(BOARD, "undo"));
  await send(agent.history(BOARD, "redo"));
  await drain();
  assertEquals(reported.flat().map((change) => [change.note, change.thread]), [
    [null, "t1"],
    ["undo", "t1"],
    ["redo", "t1"],
  ]);
});

Deno.test("activity: boundary: a change touching many blocks lists the first 50 and counts all", async () => {
  const { reported, connect, send, drain } = setup();
  const agent = await connect("agent", "Bulk", "t1");
  const notes = Array.from({ length: 120 }, (_unused, index) => note(`n${index}`));
  await send(agent.run(BOARD, notes));
  await drain();
  const [change] = reported.flat();
  assertEquals([change?.blocks.length, change?.blockCount], [50, 120]);
  assertEquals(change?.blocks[0], "n0");
});

Deno.test("activity: a board opened without a report hook keeps working as before", async () => {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const hello = client.hello({ kind: "agent", name: "Planner" }, "t1");
  await settle();
  await hello;
  const subscribed = client.subscribe(BOARD);
  await settle();
  await subscribed;
  const done = client.run(BOARD, [note("a")]);
  await settle();
  clock.advance(BATCH_MS);
  await settle();
  assertEquals((await done).type, "done");
  assert(actor.board.hasBlock("a"));
});

Deno.test("activity: hostile: a hello's thread must be a thread id", () => {
  const hello = (thread: unknown) => ({
    type: "hello",
    id: 1,
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind: "agent", name: "Planner" },
    thread,
  });
  assert(parseClientMessage(hello("t-1_A")).ok);
  assert(parseClientMessage(hello(null)).ok);
  // A hello from before threads names none, and still parses.
  const { thread: _thread, ...older } = hello(null);
  assert(parseClientMessage(older).ok);
  for (const word of PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word))) {
    assert(parseClientMessage(hello(word)).ok, word);
  }
  for (const bad of ["", "a b", "x".repeat(65), "t​1", "<script>", 7, ["t1"], { id: "t1" }]) {
    assert(!parseClientMessage(hello(bad)).ok, JSON.stringify(bad));
  }
});

Deno.test("activity: the report message carries at most its limit, newest kept", () => {
  const change = (seq: number): ActivityChange => ({
    board: BOARD,
    seq,
    at: seq,
    author: null,
    thread: null,
    note: null,
    blocks: [],
    blockCount: 0,
    counts: {
      blocks: { added: 0, changed: 0, removed: 0 },
      connectors: { added: 0, changed: 0, removed: 0 },
    },
  });
  const many = Array.from({ length: MAX_ACTIVITY_CHANGES + 5 }, (_unused, index) => change(index));
  const message = activityMessage(BOARD, many);
  assertEquals(message.type, ACTIVITY_MESSAGE);
  assertEquals(message.changes.length, MAX_ACTIVITY_CHANGES);
  assertEquals(message.changes[0]?.seq, 5);
  assertEquals(activityMessage(BOARD, []).changes, []);
});

Deno.test("activity: fifteen writers give a stream a person can follow", async () => {
  const { reported, connect, send, drain } = setup();
  const writers = await Promise.all(
    Array.from({ length: 15 }, (_unused, index) => connect("agent", `Agent ${index}`, `t${index}`)),
  );
  // Each writer makes five changes; every one is reported once, numbered in commit order, and
  // names its writer and thread.
  for (let round = 0; round < 5; round++) {
    await send(Promise.all(writers.map((writer, index) => {
      return writer.run(BOARD, [note(`w${index}r${round}`)], `round ${round}`);
    })));
  }
  await drain();
  const changes = reported.flat();
  assertEquals(changes.length, 75);
  assertEquals(changes.map((change) => change.seq), Array.from({ length: 75 }, (_u, i) => i + 1));
  for (const change of changes) {
    const index = Number(change.author?.name.replace("Agent ", ""));
    assertEquals(change.thread, `t${index}`);
    assert(change.blocks[0]?.startsWith(`w${index}r`));
  }
  assertEquals(new Set(changes.map((change) => change.thread)).size, 15);
  present(changes.at(-1), "the last change");
});
