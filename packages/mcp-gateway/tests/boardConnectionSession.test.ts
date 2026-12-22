/**
 * @module
 * An agent's board connection knows the session the board welcomed it as (ADR-0128): the one
 * every batch of changes credits its own changes to, so whoever holds the connection can tell
 * its changes from everyone else's.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import { BoardConnection, ConnectionError } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The type and id of what the connection sends, read as the fake server needs them.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A server that welcomes the connection as `session` and subscribes it, or refuses the hello
 * when `session` is null.
 */
function fakeServer(session: string | null): Transport {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const message = read(SENT, raw);
    // The hello is refused or welcomed, and a subscribe answered with an empty board.
    if (message.type === "hello" && session === null) {
      server.send({
        type: "refused",
        id: message.id,
        code: "bad_message",
        message: "no",
        locks: [],
        retryAfter: null,
      });
    } else if (message.type === "hello") {
      server.send({ type: "welcome", id: message.id, peer: { kind: "agent", name: "a", session } });
    } else if (message.type === "subscribe") {
      server.send({
        type: "subscribed",
        id: message.id,
        board: BOARD,
        seq: 0,
        state: new Uint8Array(),
        locks: [],
        presence: [],
      });
    }
  });
  return client;
}

/**
 * Board events that do nothing.
 */
const QUIET = { changed: () => {}, locksChanged: () => {}, closed: () => {} };

Deno.test("board connection session: the session the board welcomed it as", async () => {
  const connection = await BoardConnection.open(BOARD, fakeServer("s7"), "Tester", QUIET);
  assertEquals(connection.session, "s7");
  connection.close();
  // A closed connection still names the session it had.
  assertEquals(connection.session, "s7");
});

Deno.test("board connection session: a refused hello opens no connection", async () => {
  await assertRejects(
    () => BoardConnection.open(BOARD, fakeServer(null), "Tester", QUIET),
    ConnectionError,
  );
});

Deno.test("board connection session: hostile: a session named like an inherited property", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS.filter((candidate) => candidate.length > 0)) {
      const connection = await BoardConnection.open(BOARD, fakeServer(word), "Tester", QUIET);
      assertEquals(connection.session, word);
      connection.close();
    }
  });
});
