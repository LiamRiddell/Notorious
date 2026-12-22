/**
 * @module
 * A read waits for the changes its own write made (#2135): a write's `done` can arrive before the
 * batch of changes that carries it, so `caughtUp` resolves once the connection's change number
 * reaches the latest one its own requests made. It resolves at once when nothing is written or
 * the batch is already in, after its wait when the batch never comes, and as the connection
 * closes; many writes in a row each wait for their own.
 */
import { assert, assertEquals } from "@std/assert";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import { BoardConnection } from "../module.ts";
import { assertFasterThan } from "#test-kit";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The fields of a message this stand-in reads.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board that welcomes, subscribes at change 0, and answers each write `done` at once, sending its
 * batch of changes `lagMs` later, or never when `lagMs` is null; `send` lets a test push a batch.
 */
function laggingBoard(lagMs: number | null): { transport: Transport; writes: number[] } {
  const [server, client] = inProcessPair();
  const writes: number[] = [];
  let seq = 0;
  server.onMessage((raw) => {
    const message = read(SENT, raw);
    // A hello and a subscribe open the connection at change 0.
    if (message.type === "hello") {
      server.send({
        type: "welcome",
        id: message.id,
        peer: { kind: "agent", name: "a", session: "s1" },
      });
    } else if (message.type === "subscribe") {
      const subscribed = { type: "subscribed", id: message.id, board: BOARD, seq: 0 };
      server.send({ ...subscribed, state: new Uint8Array(), locks: [], presence: [] });
    } else {
      // Any other request is a write: answered now, its batch sent after the lag.
      seq += 1;
      const at = seq;
      writes.push(at);
      server.send({ type: "done", id: message.id, seq: at });
      if (lagMs === null) return;
      const commit = { session: "s1", id: message.id, seq: at, blocks: ["n1"], note: null };
      setTimeout(() => {
        server.send({
          type: "changes",
          board: BOARD,
          seq: at,
          update: new Uint8Array(),
          commits: [commit],
        });
      }, lagMs);
    }
  });
  return { transport: client, writes };
}

/**
 * Events that ignore everything.
 */
const QUIET = { changed: () => {}, locksChanged: () => {}, closed: () => {} };

/**
 * A write as the gateway sends one.
 */
const WRITE = { type: "run", board: BOARD, commands: [], note: null } as const;

Deno.test("board connection catch-up: a read after a write sees the write's change", async () => {
  const { transport } = laggingBoard(40);
  const connection = await BoardConnection.open(BOARD, transport, "Tester", QUIET);
  try {
    const done = await connection.request(WRITE);
    assertEquals(done.type, "done");
    // The answer came first: the batch has not, until the read waits for it.
    assertEquals(connection.seq, 0);
    await connection.caughtUp();
    assertEquals(connection.seq, 1);
    assertEquals(connection.activity.map((change) => change.seq), [1]);
  } finally {
    connection.close();
  }
});

Deno.test("board connection catch-up: nothing written, or the batch already in, resolves at once", async () => {
  const { transport } = laggingBoard(0);
  const connection = await BoardConnection.open(BOARD, transport, "Tester", QUIET);
  try {
    const started = performance.now();
    await connection.caughtUp();
    await connection.request(WRITE);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await connection.caughtUp();
    assertFasterThan(performance.now() - started, 1_000, "no wait was needed");
  } finally {
    connection.close();
  }
});

Deno.test("board connection catch-up: a batch that never comes ends the wait, and so does closing", async () => {
  const { transport } = laggingBoard(null);
  const connection = await BoardConnection.open(BOARD, transport, "Tester", QUIET);
  await connection.request(WRITE);
  let started = performance.now();
  await connection.caughtUp(60);
  const waited = performance.now() - started;
  assert(waited >= 50 && waited < 1_000, `waited ${waited} ms`);
  // A close while a read waits lets it answer.
  started = performance.now();
  const waiting = connection.caughtUp(10_000);
  connection.close();
  await waiting;
  assertFasterThan(performance.now() - started, 1_000, "the close ended the wait");
});

Deno.test("board connection catch-up: twenty writes in a row, each read sees its own", async () => {
  const { transport, writes } = laggingBoard(15);
  const connection = await BoardConnection.open(BOARD, transport, "Tester", QUIET);
  try {
    for (let write = 0; write < 20; write++) {
      await connection.request(WRITE);
      await connection.caughtUp();
      assertEquals(connection.seq, writes.at(-1));
    }
    assertEquals(connection.activity.length, 20);
  } finally {
    connection.close();
  }
});
