/**
 * @module
 * Moving a session out of a thread the person decided (#827, ADR-0173). A board connection is
 * retired: it takes no new request, answers those already sent, and says the last change it
 * made. A session moves to the new thread at once: its next connection says hello in it, the
 * connections of the thread it left close once answered, and its next tool answer tells the
 * agent, once. The gateway moves every session in the thread to one new thread and leaves the
 * others. Boundary: no session in the thread, a session that ended, a move to the same thread,
 * the earlier threads kept to a bound. Hostile: prototype words as thread ids, a session closed
 * during the move, a request sent while the move waits, many moves at once.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type ServerMessage, type Transport } from "@notorious/protocol";
import { fieldsOf, number, ownField, read, text } from "@notorious/validation";
import {
  AgentSession,
  BoardConnection,
  ConnectionError,
  latestByBoard,
  MAX_EARLIER_THREADS,
  McpGateway,
  NOTHING_MOVED,
  serveMcp,
  THREAD_MOVED_META,
  threadMoveSentence,
  type ToolResult,
  withThreadNotice,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER_BOARD = "01JB8Q00000000000000000BRE";

/**
 * The type and id of what a connection sends, read as the fake board needs them.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board that welcomes and subscribes each connection, answers each run with the next change
 * number, and records the thread each hello named and the thread each run went out in. While
 * `hold` is set, runs wait until `release` answers them.
 */
function fakeBoard() {
  const hellos: (string | null)[] = [];
  const runs: (string | null)[] = [];
  const record = { connects: 0, closes: 0, seq: 0, hold: false, hellos, runs };
  const waiting: (() => void)[] = [];
  const connect = (): Transport => {
    record.connects++;
    const [server, client] = inProcessPair();
    let thread: string | null = null;
    server.onClose(() => record.closes++);
    server.onMessage((raw) => {
      const { type, id } = read(SENT, raw);
      if (type === "hello") {
        const named = ownField(raw, "thread");
        thread = typeof named === "string" ? named : null;
        record.hellos.push(thread);
        server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
      } else if (type === "subscribe") {
        const board = ownField(raw, "board");
        const subscribed = {
          type: "subscribed",
          id,
          board,
          seq: record.seq,
          state: new Uint8Array(),
        };
        server.send({ ...subscribed, locks: [], presence: [] });
      } else if (type === "run") {
        // The run goes in the thread its connection said hello in.
        const answer = () => {
          record.seq++;
          record.runs.push(thread);
          server.send({ type: "done", id, seq: record.seq });
        };
        if (record.hold) waiting.push(answer);
        else answer();
      }
    });
    return client;
  };
  const release = () => {
    for (const answer of waiting.splice(0)) answer();
  };
  return { connect, record, release };
}

/**
 * A gateway on a fake board whose new threads are `thread-1`, `thread-2` and so on, unless
 * `threads` names them, and a way to start a session.
 */
function setUp(threads: readonly string[] = []) {
  const board = fakeBoard();
  let made = 0;
  const newThread = () => threads[made++] ?? `thread-${made}`;
  const gateway = new McpGateway({ boards: { list: () => [] }, connect: board.connect, newThread });
  let next = 0;
  const start = (name = "Scout"): AgentSession => {
    const request = { id: next++, method: "initialize", params: {} };
    const scope = { readOnly: false, boards: "all" as const };
    return present(gateway.initialize({ name, scope }, request).session, "a session");
  };
  return { gateway, board, start };
}

/**
 * A run message adding one note, as an edit tool sends it.
 */
function addRun(id: string) {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120 };
  return {
    type: "run",
    board: BOARD,
    commands: [{ command: "board.block.add", input: { block } }],
    note: null,
  };
}

/**
 * The result of a tool call through the gateway, read without a type assertion.
 */
async function callAdd(
  gateway: McpGateway,
  session: AgentSession,
  id: number,
): Promise<Record<string, unknown>> {
  const block = { id: `n${id}`, kind: "note", x: 0, y: 0, w: 320, h: 120 };
  const params = { name: "board_block_add", arguments: { board: BOARD, block } };
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id, method: "tools/call", params },
  });
  const result = ownField(response, "result");
  return typeof result === "object" && result !== null ? { ...result } : {};
}

Deno.test("latestByBoard: keeps each board's latest change, in the order boards first appear", () => {
  const changes = [
    { board: BOARD, seq: 3 },
    { board: OTHER_BOARD, seq: 9 },
    { board: BOARD, seq: 7 },
    { board: BOARD, seq: 5 },
  ];
  assertEquals(latestByBoard(changes), [{ board: BOARD, seq: 7 }, { board: OTHER_BOARD, seq: 9 }]);
  assertEquals(latestByBoard([]), []);
});

Deno.test("latestByBoard: boundary and hostile: numbers that name no change are left out", () => {
  const odd = [0, -0, -1, 1.5, Number.NaN, Infinity, -Infinity, 2 ** 53, Number.MAX_VALUE];
  assertEquals(latestByBoard(odd.map((seq) => ({ board: BOARD, seq }))), []);
  assertEquals(latestByBoard([{ board: BOARD, seq: Number.MAX_SAFE_INTEGER }]), [
    { board: BOARD, seq: Number.MAX_SAFE_INTEGER },
  ]);
  return expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.map((board, at) => ({ board, seq: at + 1 }));
    assertEquals(latestByBoard(words), words);
  });
});

Deno.test("withThreadNotice: adds the sentence and the notice, and keeps the answer", () => {
  const notice = { from: "thread-a", to: "thread-b", decision: "discarded" as const };
  const result: ToolResult = {
    content: [{ type: "text", text: "Done." }],
    structuredContent: { seq: 4 },
    _meta: { kept: true },
  };
  const told = withThreadNotice(result, notice);
  assertEquals(told.content[0], { type: "text", text: "Done." });
  assertEquals(told.content[1], { type: "text", text: threadMoveSentence(notice) });
  assertEquals(told.structuredContent, { seq: 4 });
  assertEquals(told._meta, { kept: true, [THREAD_MOVED_META]: notice });
  assertEquals(result.content.length, 1, "the answer given is not changed");
  // The sentence names both threads and what the person chose.
  const sentence = threadMoveSentence(notice);
  for (const part of ["discard", "thread-a", "thread-b", "thread_read"]) {
    assert(sentence.includes(part), part);
  }
  assert(threadMoveSentence({ ...notice, decision: "accepted" }).includes("chose to accept"));
});

Deno.test("withThreadNotice: hostile: a refusal stays a refusal, and markup stays text", () => {
  const notice = { from: "<script>", to: "__proto__", decision: "accepted" as const };
  const refusal: ToolResult = { content: [{ type: "text", text: "Refused" }], isError: true };
  const told = withThreadNotice(refusal, notice);
  assertEquals(told.isError, true);
  assert(told.content[1]?.text.includes("<script>"));
  assertEquals(Object.keys(present(told._meta, "the meta")), [THREAD_MOVED_META]);
});

Deno.test("retire: a request sent before is answered, one after is refused without being sent", async () => {
  const board = fakeBoard();
  const events = { changed: () => {}, locksChanged: () => {}, closed: () => {} };
  const connection = await BoardConnection.open(BOARD, board.connect(), "Scout", events);
  assertEquals(connection.lastWritten, 0);
  board.record.hold = true;
  const before = connection.request(addRun("n1"));
  let retired = false;
  const retiring = connection.retire().then(() => retired = true);
  assert(connection.retired);
  const after = await connection.request(addRun("n2"));
  assertEquals([after.type, ownField(after, "message")], [
    "refused",
    "your thread changed; call again",
  ]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(retired, false, "retiring waits for the request already sent");
  board.release();
  await retiring;
  assertEquals((await before).type, "done");
  assertEquals(board.record.runs.length, 1, "only the request sent before went out");
  assertEquals(connection.lastWritten, 1);
  connection.close();
});

Deno.test("retire: boundary: nothing waiting, a closed connection, and retiring twice", async () => {
  const board = fakeBoard();
  const events = { changed: () => {}, locksChanged: () => {}, closed: () => {} };
  const connection = await BoardConnection.open(BOARD, board.connect(), "Scout", events);
  for (let i = 0; i < 3; i++) await connection.request(addRun(`n${i}`));
  assertEquals(connection.lastWritten, 3, "the latest change it made");
  await connection.retire();
  await connection.retire();
  connection.close();
  await connection.retire();
  // A closed connection answers that it closed, before it says the thread changed.
  const reply: ServerMessage = await connection.request(addRun("late"));
  assertEquals(ownField(reply, "message"), "the connection to the board closed");
});

Deno.test("moveThread: the session's next connection says hello in the new thread", async () => {
  const { board, start } = setUp();
  const session = start();
  const first = session.thread;
  await session.request(BOARD, addRun("n1"));
  const landed = await session.moveThread("thread-new", "discarded");
  assertEquals(landed, [{ board: BOARD, seq: 1 }], "the change the decision covers");
  assertEquals(session.thread, "thread-new");
  assertEquals(session.earlierThreads, [first]);
  assertEquals(board.record.closes, 1, "the old thread's connection closed");
  await session.request(BOARD, addRun("n2"));
  assertEquals(board.record.hellos, [first, "thread-new"]);
  assertEquals(board.record.runs, [first, "thread-new"]);
  assert(session.workedIn(first) && session.workedIn("thread-new"));
  assert(!session.workedIn("thread-other") && !session.workedIn(undefined));
  assertEquals(session.takeMoveNotice(), {
    from: first,
    to: "thread-new",
    decision: "discarded",
  });
  assertEquals(session.takeMoveNotice(), null, "told once");
  await session.close();
});

Deno.test("moveThread: boundary: no connection, the same thread, an ended session", async () => {
  const { board, start } = setUp();
  const session = start();
  const first = session.thread;
  assertEquals(await session.moveThread(first, "accepted"), [], "already there");
  assertEquals(session.takeMoveNotice(), null);
  assertEquals(await session.moveThread("thread-x", "accepted"), [], "nothing open to retire");
  assertEquals(session.thread, "thread-x");
  // A read changes nothing, so it lands nothing.
  await session.connection(BOARD);
  assertEquals(await session.moveThread("thread-y", "accepted"), []);
  await session.close();
  assertEquals(await session.moveThread("thread-z", "accepted"), [], "an ended session");
  assertEquals(session.thread, "thread-y");
  assertEquals(board.record.connects, 1);
});

Deno.test("moveThread: boundary: earlier threads are kept to MAX_EARLIER_THREADS", async () => {
  const { start } = setUp();
  const session = start();
  const first = session.thread;
  for (let i = 0; i <= MAX_EARLIER_THREADS; i++) {
    await session.moveThread(`thread-m${i}`, "accepted");
  }
  assertEquals(session.earlierThreads.length, MAX_EARLIER_THREADS);
  assert(!session.workedIn(first), "the oldest is forgotten");
  assertEquals(session.earlierThreads.at(-1), `thread-m${MAX_EARLIER_THREADS - 1}`);
  await session.close();
});

Deno.test("moveThread: a request under way lands before the move answers, never after in the old thread", async () => {
  const { board, start } = setUp();
  const session = start();
  const first = session.thread;
  await session.connection(BOARD);
  board.record.hold = true;
  const underWay = session.request(BOARD, addRun("n1"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const moving = session.moveThread("thread-new", "discarded");
  // A request sent while the move waits goes out in the new thread, once the old one closed.
  const during = session.request(BOARD, addRun("n2"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  board.release();
  assertEquals(await moving, [{ board: BOARD, seq: 1 }]);
  assertEquals((await underWay).type, "done");
  board.record.hold = false;
  assertEquals((await during).type, "done");
  assertEquals(board.record.runs, [first, "thread-new"]);
  assertEquals(board.record.hellos, [first, "thread-new"]);
  await session.close();
});

Deno.test("moveThread: hostile: a session closed during the move opens nothing after", async () => {
  const { board, start } = setUp();
  const session = start();
  await session.connection(BOARD);
  board.record.hold = true;
  const underWay = session.request(BOARD, addRun("n1"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const moving = session.moveThread("thread-new", "discarded");
  const during = session.request(BOARD, addRun("n2"));
  // Closing waits for the connections it holds, the one waiting on the move among them.
  const closing = session.close();
  board.release();
  await closing;
  await moving;
  await underWay;
  await assertRejects(() => during, ConnectionError);
  assertEquals(board.record.connects, 1, "no connection opened after it ended");
  assertEquals(board.record.closes, 1);
});

Deno.test("gateway moveThread: moves every session in the thread to one new thread, and no other", async () => {
  // Two sessions share a thread, as one piece of work; a third works in its own.
  const { gateway, board, start } = setUp(["shared", "shared", "alone", "moved"]);
  const scout = start("Scout");
  const helper = start("Helper");
  const other = start("Other");
  for (const session of [scout, helper, other]) await session.request(BOARD, addRun("n"));
  const move = await gateway.moveThread("shared", "accepted");
  assertEquals(move, { moved: 2, thread: "moved", landed: [{ board: BOARD, seq: 2 }] });
  assertEquals([scout.thread, helper.thread, other.thread], ["moved", "moved", "alone"]);
  assertEquals(await gateway.moveThread("shared", "accepted"), NOTHING_MOVED, "none left in it");
  assertEquals(await gateway.moveThread("nobody", "discarded"), NOTHING_MOVED);
  assertEquals(board.record.closes, 2, "only the moved sessions' connections closed");
  await gateway.closeAll();
});

Deno.test("gateway moveThread: the next tool answer says the thread changed, once", async () => {
  const { gateway, start } = setUp(["first", "second"]);
  const session = start();
  const before = await callAdd(gateway, session, 1);
  assertEquals(ownField(before, "_meta"), undefined);
  await gateway.moveThread("first", "discarded");
  const told = await callAdd(gateway, session, 2);
  const meta = ownField(told, "_meta");
  assertEquals(ownField(meta, THREAD_MOVED_META), {
    from: "first",
    to: "second",
    decision: "discarded",
  });
  assert(JSON.stringify(ownField(told, "content")).includes("new thread, second"));
  assertEquals(ownField(await callAdd(gateway, session, 3), "_meta"), undefined, "told once");
  await gateway.closeAll();
});

Deno.test("gateway moveThread: hostile: prototype words as thread ids, and many moves at once", async () => {
  await expectPrototypeUntouched(async () => {
    const { gateway, start } = setUp([...PROTOTYPE_WORDS, ...PROTOTYPE_WORDS.map((w) => `${w}2`)]);
    const sessions = PROTOTYPE_WORDS.map(() => start());
    assertEquals(sessions.map((session) => session.thread), PROTOTYPE_WORDS);
    await Promise.all(sessions.map((session) => session.request(BOARD, addRun("n"))));
    // Every thread is decided at once, and each twice: one move each, the second finds none.
    const moves = await Promise.all(
      [...PROTOTYPE_WORDS, ...PROTOTYPE_WORDS].map((word) => gateway.moveThread(word, "accepted")),
    );
    assertEquals(moves.filter((move) => move.moved === 1).length, PROTOTYPE_WORDS.length);
    assertEquals(moves.filter((move) => move.moved === 0).length, PROTOTYPE_WORDS.length);
    assert(sessions.every((session) => !PROTOTYPE_WORDS.includes(session.thread)));
    const odd = Reflect.apply(gateway.moveThread, gateway, [{ toString: () => "x" }, "accepted"]);
    assertEquals(await odd, NOTHING_MOVED);
    await gateway.closeAll();
  });
});

Deno.test("endpoint moveThread: the endpoint moves the sessions as the gateway does", async () => {
  const { gateway, start } = setUp(["first", "second"]);
  const endpoint = serveMcp({
    gateway,
    access: () => ({ scope: { readOnly: false, boards: "all" } }),
    port: 0,
  });
  try {
    const session = start();
    assertEquals(await endpoint.moveThread("first", "discarded"), {
      moved: 1,
      thread: "second",
      landed: [],
    });
    assertEquals(session.thread, "second");
  } finally {
    await endpoint.close();
  }
});
