import { assert, assertEquals, assertRejects } from "@std/assert";
import { Board, CrdtDocument } from "@notorious/model";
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

Deno.test("history worker: lists what others changed since a point, and the caller keeps its bytes", async () => {
  const channel = await start();
  const client = new ReplayClient(channel);
  try {
    const board = Board.create();
    // The point is the empty board, so the one note Ana adds next is all there is to list.
    const question = {
      point: { heads: board.document.frontiers(), at: 0 },
      until: null,
      taken: 1,
      self: { kind: "person", name: "Sam" },
      from: 0,
      count: 200,
    } as const;
    board.addBlock({ id: "n1", kind: "note", x: 1, y: 2, w: 10, h: 10 });
    const ana = { kind: "person", name: "Ana" } as const;
    board.commit(writeCommitMessage(ana, "a new idea", null, 1));
    const bytes = board.document.exportSnapshot();
    const answer = await client.changed(bytes, question);
    assert(typeof answer === "object");
    assertEquals(answer.rows.map((row) => [row.id, row.kinds, row.note]), [
      ["block:n1:person:Ana", ["added"], "a new idea"],
    ]);
    assert(bytes.byteLength > 0, "the bytes were copied, not taken");
    const other = { ...question, point: { heads: ["1@2"], at: 0 } };
    assertEquals(await client.changed(bytes, other), "unknown");
    await assertRejects(
      () => client.changed(new Uint8Array([1, 2]), question),
      ProtocolError,
      "could not be read",
    );
  } finally {
    channel.close();
  }
});

/**
 * What Sam asks of a board since `heads`, or its present point when that is null.
 */
function samAsks(heads: string[] | null) {
  return {
    point: heads === null ? null : { heads, at: 0 },
    until: null,
    taken: 1,
    self: { kind: "person", name: "Sam" },
    from: 0,
    count: 200,
  } as const;
}

/**
 * A board with the note `n1` on it.
 */
function boardWithNote(): Board {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 1, y: 2, w: 10, h: 10 });
  board.commit();
  return board;
}

/**
 * Moves the note as Ana, on a device whose clock reads `now` in milliseconds.
 */
function anaMoves(board: Board, now: number): void {
  const clock = Date.now;
  Date.now = () => now;
  try {
    board.moveBlock("n1", 900, 900);
    board.commit(writeCommitMessage({ kind: "person", name: "Ana" }, null, null, 1));
  } finally {
    Date.now = clock;
  }
}

/**
 * What device `index` wrote on its own copy of the board in `start`, unseen by the others.
 */
function editApart(start: Uint8Array, index: number): Uint8Array {
  const document = CrdtDocument.create();
  document.import(start);
  const before = document.version();
  const board = Board.open(document);
  board.moveBlock("n1", index + 5, 5);
  board.commit();
  return document.exportSince(before);
}

Deno.test("history worker: a change stamped with a time no list can carry is listed with none", async () => {
  const channel = await start();
  const client = new ReplayClient(channel);
  try {
    // The first is the first whole second past 2^53 milliseconds (#837). The last is an ordinary
    // time, later than the board, since Loro never stamps a change before the one it follows.
    for (const [now, at] of [[9007199254741000, 0], [1e18, 0], [4e12, 4e12]] as const) {
      const board = boardWithNote();
      const point = board.document.frontiers();
      anaMoves(board, now);
      const answer = await client.changed(board.document.exportSnapshot(), samAsks(point));
      assert(typeof answer === "object");
      assertEquals(
        answer.rows.map((row) => [row.id, row.kinds, row.at]),
        [["block:n1:person:Ana", ["moved"], at]],
        String(now),
      );
    }
  } finally {
    channel.close();
  }
});

Deno.test("history worker: a board many devices wrote on apart gives a point it takes back", async () => {
  const channel = await start();
  const client = new ReplayClient(channel);
  try {
    // Each device writes on its own copy, so the board has a head for each. The point the first
    // look gives is asked about twice: with nothing written since, and after Ana moved the note.
    for (const devices of [2, 65, 500]) {
      const board = boardWithNote();
      const shared = board.document.exportSnapshot();
      board.document.importBatch(
        Array.from({ length: devices }, (_, index) => editApart(shared, index)),
      );
      const first = await client.changed(board.document.exportSnapshot(), samAsks(null));
      assert(typeof first === "object");
      assertEquals(first.point.heads.length, devices);
      const same = await client.changed(
        board.document.exportSnapshot(),
        samAsks(first.point.heads),
      );
      assert(typeof same === "object");
      assertEquals([same.total, same.point.heads.length], [0, devices]);
      anaMoves(board, 4e12);
      const later = await client.changed(
        board.document.exportSnapshot(),
        samAsks(first.point.heads),
      );
      assert(typeof later === "object");
      assertEquals(later.rows.map((row) => row.id), ["block:n1:person:Ana"], `${devices} heads`);
    }
  } finally {
    channel.close();
  }
});
