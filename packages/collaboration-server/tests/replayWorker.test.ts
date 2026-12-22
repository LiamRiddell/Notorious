import { assert, assertEquals, assertRejects } from "@std/assert";
import { Board } from "@notorious/model";
import { ProtocolError, WorkerChannel } from "@notorious/protocol";
import { HISTORY_WORKER_URL, ReplayClient, writeCommitMessage } from "../module.ts";
import { randomHistory } from "./replayFixture.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * How long a fresh worker has for its first answer, as the core's `THREAD_START_TIMEOUT_MS`
 * gives it: that answer waits for the worker's code to load, which on a busy machine takes far
 * longer than the 5 s a later request has (#1260).
 */
const FIRST_ANSWER_MS = 30_000;

/**
 * The history worker with no permissions at all: it works on the bytes it is sent. It is
 * answered once its code has loaded, as the core starts each of its threads, so later requests
 * have their usual time.
 */
async function start(): Promise<WorkerChannel> {
  const channel = opened();
  try {
    await channel.ping(FIRST_ANSWER_MS);
  } catch (error) {
    channel.close();
    throw error;
  }
  return channel;
}

/**
 * The worker's channel, before its code has loaded.
 */
function opened(): WorkerChannel {
  return new WorkerChannel(
    new Worker(HISTORY_WORKER_URL, {
      type: "module",
      name: "history",
      deno: {
        permissions: {
          read: false,
          write: false,
          net: false,
          env: false,
          run: false,
          ffi: false,
          sys: false,
          import: false,
        },
      },
    }),
  );
}

Deno.test("history worker: answers pings as history, with no permissions", async () => {
  const channel = await start();
  try {
    const pong = await channel.ping();
    assertEquals(pong.role, "history");
    assert(Object.values(pong.permissions).every((grant) => grant === "restricted"));
  } finally {
    channel.close();
  }
});

Deno.test("history worker: opens a session, scrubs, compares and closes", async () => {
  const channel = await start();
  const client = new ReplayClient(channel);
  try {
    const history = randomHistory(120);
    const opened = await client.open("r1", BOARD, history.bytes);
    assertEquals(opened.changes, history.states.length);
    const first = await client.seek("r1", { index: opened.changes - 1 });
    assertEquals(first?.full, true);
    assertEquals(first?.blocks.length, history.states.at(-1)?.blocks.size);
    const back = await client.seek("r1", { index: 10 });
    assertEquals(back?.full, false);
    const page = await client.timeline("r1", 0, 5, { kind: "agent", name: null });
    assert(page.entries.every((entry) => entry.author?.kind === "agent"));
    const compared = await client.compare("r1", { index: -1 }, { time: Date.now() });
    assertEquals(compared.added.length, history.states.at(-1)?.blocks.size);
    await client.close("r1");
    await assertRejects(() => client.seek("r1", { index: 0 }), ProtocolError, "not open");
  } finally {
    channel.close();
  }
});

Deno.test("history worker: a board unloaded meanwhile still replays from its copy", async () => {
  const channel = await start();
  const client = new ReplayClient(channel);
  try {
    const board = Board.create();
    board.addBlock({ id: "n1", kind: "note", x: 1, y: 2, w: 10, h: 10, text: "kept" });
    board.commit("add");
    const bytes = board.document.exportSnapshot();
    await client.open("a", BOARD, bytes);
    await client.open("b", BOARD, bytes);
    // The live board is gone: the sessions hold their own copies of its history.
    bytes.fill(0);
    const [left, right] = await Promise.all([
      client.seek("a", { index: 1 }),
      client.seek("b", { index: 0 }),
    ]);
    assertEquals(left?.blocks.map((block) => block.text), ["kept"]);
    assertEquals(right?.blocks, []);
  } finally {
    channel.close();
  }
});

Deno.test("history worker: hostile messages get named refusals and the worker keeps going", async () => {
  // Each refusal is a named error reply, and the worker still answers afterwards.
  const channel = await start();
  const client = new ReplayClient(channel);
  try {
    await assertRejects(
      () => channel.call({ type: "replay.seek", session: "r1", at: { index: Number.NaN } }),
      ProtocolError,
      "whole number",
    );
    await assertRejects(
      () =>
        channel.call({
          type: "replay.open",
          session: "__proto__",
          board: BOARD,
          state: new Uint8Array([7]),
        }),
      ProtocolError,
      "could not be read",
    );
    await assertRejects(() => channel.call({ type: "replay.unknown" }), ProtocolError, "unknown");
    assertEquals((await channel.ping()).role, "history");
    const opened = await client.open("__proto__", BOARD, Board.create().document.exportSnapshot());
    assertEquals(opened.changes, 1);
  } finally {
    channel.close();
  }
});

Deno.test("history worker: plans taking a thread's work back, and the plan reads back whole", async () => {
  const channel = await start();
  const client = new ReplayClient(channel);
  try {
    const board = Board.create();
    const person = { kind: "person" as const, name: "Sam" };
    const agent = { kind: "agent" as const, name: "Scout" };
    board.addBlock({ id: "mine", kind: "note", x: 0, y: 0, w: 320, h: 120 });
    board.commit(writeCommitMessage(person, null, null, 1));
    board.addBlock({ id: "theirs", kind: "note", x: 9, y: 9, w: 320, h: 120, text: "Draft" });
    board.moveBlock("mine", 50, 50);
    board.commit(writeCommitMessage(agent, null, "t-scout", 2));
    await client.open("r1", BOARD, board.document.exportSnapshot());
    const plan = await client.discard("r1", "t-scout");
    assertEquals(plan.calls, [
      { command: "board.block.remove", input: { id: "theirs" } },
      { command: "board.block.move", input: { id: "mine", x: 0, y: 0 } },
    ]);
    assertEquals([plan.changes, plan.restored, plan.kept], [1, 2, 0]);
    const nothing = await client.discard("r1", "t-nobody");
    assertEquals([nothing.calls.length, nothing.changes], [0, 0]);
    // A thread id outside its pattern, and a session not open, are refused by name.
    await assertRejects(() => client.discard("r1", "<script>"), ProtocolError, "thread");
    await assertRejects(() => client.discard("r2", "t-scout"), ProtocolError, "not open");
  } finally {
    channel.close();
  }
});
