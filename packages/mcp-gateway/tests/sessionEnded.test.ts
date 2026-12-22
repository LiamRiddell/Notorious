/**
 * @module
 * A session that ended opens no board connection (#794): a tool call still running when the
 * session was deleted, swept or closed with the gateway asks for its board after the end, and is
 * refused with `not_ready` instead of opening a connection nothing would close, which in the core
 * kept the agent counted on the board for good. Boundary: a connection opening as the session
 * ends, closing twice. Hostile: prototype words as board ids, hundreds of calls in flight.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import { AgentSession, ConnectionError, McpGateway } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The type and id of what a connection sends, read as the fake board needs them.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board that counts the connections it is asked for and those closed, and welcomes and
 * subscribes each; a read is answered with no blocks.
 */
function fakeBoard() {
  const counts = { connects: 0, closes: 0 };
  const connect = (): Transport => {
    counts.connects++;
    const [server, client] = inProcessPair();
    server.onClose(() => counts.closes++);
    server.onMessage((raw) => {
      // A hello is welcomed, a subscribe answered with an empty board, a read with no blocks.
      const { type, id } = read(SENT, raw);
      if (type === "hello") {
        server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
      } else if (type === "subscribe") {
        const state = new Uint8Array();
        server.send({
          type: "subscribed",
          id,
          board: BOARD,
          seq: 0,
          state,
          locks: [],
          presence: [],
        });
      } else {
        server.send({ type: "blocks", id, seq: 0, blocks: [], connectors: [] });
      }
    });
    return client;
  };
  return { connect, counts };
}

/**
 * A gateway whose board list answers only once `release` is called, as a vault worker that is
 * slow to answer, and an agent's session on it.
 */
function setUp() {
  const board = fakeBoard();
  let release = () => {};
  const listed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const gateway = new McpGateway({
    boards: { list: () => listed.then(() => [{ id: BOARD, name: "Trip" }]) },
    connect: board.connect,
  });
  const start = { id: 0, method: "initialize", params: {} };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  const readBlocks = (id: number) =>
    gateway.handle(session, {
      kind: "request",
      request: {
        id,
        method: "tools/call",
        params: { name: "board_block_read", arguments: { board: BOARD } },
      },
    });
  return { board, gateway, session, release, readBlocks };
}

Deno.test("session ended: a connection asked for after the end is refused, none opened", async () => {
  const { board, gateway, session } = setUp();
  await gateway.close(session);
  const refusal = await assertRejects(() => session.connection(BOARD), ConnectionError);
  assertEquals(refusal.reason, "not_ready");
  assertEquals(refusal.code, "agent.connection-refused");
  assertEquals(board.counts.connects, 0);
  assertEquals(session.boards, []);
});

Deno.test("session ended: a tool call in flight when the session ends opens nothing (#794)", async () => {
  const { board, gateway, session, release, readBlocks } = setUp();
  const call = readBlocks(1);
  await gateway.close(session);
  release();
  const answer = JSON.stringify(await call);
  assert(answer.includes("not_ready"), answer);
  assertEquals(board.counts.connects, 0);
  assertEquals(session.boards, []);
});

Deno.test("session ended: boundary: a connection opening as the session ends is closed with it", async () => {
  const { board, gateway, session } = setUp();
  const opening = session.connection(BOARD);
  await gateway.close(session);
  await opening;
  assertEquals(board.counts, { connects: 1, closes: 1 });
  // Closing again changes nothing and opens nothing.
  await gateway.close(session);
  await assertRejects(() => session.connection(BOARD), ConnectionError);
  assertEquals(board.counts, { connects: 1, closes: 1 });
});

Deno.test("session ended: realistic: the gateway closing every session refuses the calls in flight", async () => {
  const { board, gateway, session, release, readBlocks } = setUp();
  const calls = Array.from({ length: 90 }, (_, index) => readBlocks(index + 1));
  await gateway.closeAll();
  release();
  const answers = await Promise.all(calls);
  assert(answers.every((answer) => JSON.stringify(answer).includes("not_ready")));
  assertEquals(board.counts.connects, 0);
  assertEquals(session.boards, []);
});

Deno.test("session ended: hostile: prototype words as boards are refused alike", async () => {
  const { board, gateway, session } = setUp();
  await gateway.close(session);
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      await assertRejects(() => session.connection(word), ConnectionError, undefined, word);
    }
  });
  assertEquals(board.counts.connects, 0);
});
