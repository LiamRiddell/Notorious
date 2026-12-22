/**
 * @module
 * The writes the core makes for a session on a connection of its own are held by the session
 * (ADR-0505, the review of #2729): a ticket says whether the write may still land (the session
 * ended, its thread moved, its scope no longer reaches the board), a thread move waits for the
 * writes under way and counts the changes they landed, a write begun after the move checks the new
 * thread, and the ticket names the session the board knows the agent's own connection by, so its
 * locks count. A session that ended, an unknown board and hostile board names are refused or
 * answered with nothing, never a crash.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { HeldWrites } from "../src/heldWrites.ts";
import { AgentSession, McpGateway } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000BRE";
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board that welcomes each connection as session `s7` and subscribes it.
 */
function connect(): Transport {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const { type, id } = read(SENT, raw);
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "Scout", session: "s7" } });
    } else if (type === "subscribe") {
      const subscribed = { type: "subscribed", id, board: BOARD, seq: 0, state: new Uint8Array() };
      server.send({ ...subscribed, locks: [], presence: [] });
    }
  });
  return client;
}

/**
 * A gateway and a session scoped to `boards`.
 */
function setUp(boards: "all" | readonly string[] = "all") {
  let made = 0;
  const gateway = new McpGateway({
    boards: { list: () => [] },
    connect,
    newThread: () => `thread-${++made}`,
  });
  const request = { id: 1, method: "initialize", params: {} };
  const scope = { readOnly: false, boards };
  const session = present(gateway.initialize({ name: "Scout", scope }, request).session, "session");
  assert(session instanceof AgentSession);
  return { gateway, session };
}

Deno.test("held writes: a ticket lets a write land while the session is as it began", () => {
  const { session } = setUp();
  const { ticket, end } = session.beginWrite();
  assertEquals(ticket.check(BOARD), null);
  assertEquals(ticket.check(OTHER), null);
  end();
  // Ending twice, or asking after the end, is harmless.
  end();
  assertEquals(ticket.check(BOARD), null);
});

Deno.test("held writes: a ticket refuses once the session ended, even for a write begun before", async () => {
  const { session } = setUp();
  const { ticket, end } = session.beginWrite();
  await session.close();
  assertEquals(ticket.check(BOARD), "this session has ended");
  end();
  // A write begun after the end is refused from the start.
  assertEquals(session.beginWrite().ticket.check(BOARD), "this session has ended");
});

Deno.test("held writes: a ticket refuses for a board the scope no longer reaches, and not for another", () => {
  const { session } = setUp([BOARD, OTHER]);
  const { ticket } = session.beginWrite();
  assertEquals(ticket.check(BOARD), null);
  // The person narrows the agent's scope to one board while the write is under way.
  session.widen({ readOnly: false, boards: [OTHER] });
  assertEquals(ticket.check(BOARD), "the agent's scope no longer reaches that board");
  assertEquals(ticket.check(OTHER), null);
  // A board named like a prototype is no board of the scope.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(ticket.check(word), "the agent's scope no longer reaches that board", word);
  }
});

Deno.test("held writes: a thread move waits for the write under way, which now refuses, and counts what it landed", async () => {
  const { session } = setUp();
  const { ticket, end } = session.beginWrite();
  assertEquals(ticket.check(BOARD), null);
  // The write has sent its change and is waiting for the answer when the person decides.
  let moved = false;
  const moving = session.moveThread("thread-9", "discarded").then((landed) => {
    moved = true;
    return landed;
  });
  await new Promise((done) => setTimeout(done, 10));
  assertEquals(moved, false, "the move waits for the write to end");
  // The thread moved: the next question of the write says so, so it sends nothing more.
  assertEquals(ticket.check(BOARD), "the conversation moved on while this was made");
  ticket.landed(BOARD, 42);
  end();
  assertEquals(await moving, [{ board: BOARD, seq: 42 }]);
  // A write begun after the move belongs to the new thread and may land.
  assertEquals(session.beginWrite().ticket.check(BOARD), null);
});

Deno.test("held writes: a move with no write under way answers as it did, and a write that never landed adds nothing", async () => {
  const { session } = setUp();
  assertEquals(await session.moveThread("thread-9", "accepted"), []);
  const { ticket, end } = session.beginWrite();
  const moving = session.moveThread("thread-10", "discarded");
  assert(ticket.check(BOARD) !== null);
  end();
  assertEquals(await moving, []);
});

Deno.test("held writes: many writes under way are all waited for, and the board's latest change is counted once", async () => {
  const { session } = setUp();
  const held = Array.from({ length: 20 }, () => session.beginWrite());
  const moving = session.moveThread("thread-9", "discarded");
  held.forEach(({ ticket }, at) => ticket.landed(BOARD, at + 1));
  for (const { end } of held) end();
  assertEquals(await moving, [{ board: BOARD, seq: 20 }]);
});

Deno.test("held writes: the ticket names the session the board knows the agent's own connection by, or none", async () => {
  const { gateway, session } = setUp();
  const { ticket } = session.beginWrite();
  // No connection to the board yet: no lock of the agent's to act under.
  assertEquals(await ticket.holder(BOARD), null);
  await session.connection(BOARD);
  assertEquals(await ticket.holder(BOARD), "s7");
  assertEquals(await ticket.holder(OTHER), null);
  assertEquals(await ticket.holder("__proto__"), null);
  await gateway.closeAll();
});

Deno.test("held writes: a write that never ends does not hold the thread move past the limit, and the wait is logged", async () => {
  const held = new HeldWrites();
  const state = () => ({
    ended: false,
    thread: "t",
    mayUse: () => true,
    holder: () => Promise.resolve(null),
  });
  const done = held.begin(state);
  const hung = held.begin(state);
  done.ticket.landed(BOARD, 5);
  done.end();
  const lines: string[] = [];
  const restore = routeErrorLog((line) => void lines.push(line));
  try {
    // The one that ended is counted, the one that hung is not waited for past the limit.
    assertEquals(await held.drain(20), [{ board: BOARD, seq: 5 }]);
  } finally {
    restore();
  }
  assertEquals(lines.length, 1);
  assert(lines[0]?.includes("operation.timed-out"), lines[0]);
  hung.end();
  // With nothing hung, no wait is logged.
  const quiet = await held.drain(20);
  assertEquals(quiet, []);
});

Deno.test("held writes: a write that landed and ended before the move is counted by it, once, the latest of each board", async () => {
  const { session } = setUp();
  for (const [board, seq] of [[BOARD, 7], [BOARD, 4], [OTHER, 9]] as const) {
    const { ticket, end } = session.beginWrite();
    ticket.landed(board, seq);
    end();
  }
  const landed = await session.moveThread("thread-9", "accepted");
  assertEquals(
    landed.toSorted((first, second) => first.seq - second.seq),
    [{ board: BOARD, seq: 7 }, { board: OTHER, seq: 9 }],
  );
  // Counted for the thread it was made in, not carried into the next move.
  assertEquals(await session.moveThread("thread-10", "accepted"), []);
});
