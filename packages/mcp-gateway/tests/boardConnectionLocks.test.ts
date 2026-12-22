/**
 * An agent's board connection keeps the board's whole lock table from the changes the server
 * sends (#458): `subscribed` carries every lock, each `locks` message only what changed.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type LockDetails, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import { BoardConnection } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The type and id of what the connection sends, read as the fake server needs them.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A lock on `block` held by another agent.
 */
function lock(block: string): LockDetails {
  return {
    block,
    kind: "held",
    holder: { kind: "agent", name: "Other", session: "s9" },
    expires: 1,
  };
}

/**
 * A server that welcomes the connection and subscribes it with `locks`, and hands back its end
 * so a test can send what it likes after.
 */
function fakeServer(locks: readonly LockDetails[]): { client: Transport; server: Transport } {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const message = read(SENT, raw);
    if (message.type === "hello") {
      server.send({
        type: "welcome",
        id: message.id,
        peer: { kind: "agent", name: "a", session: "s1" },
      });
    } else if (message.type === "subscribe") {
      const state = new Uint8Array();
      server.send({
        type: "subscribed",
        id: message.id,
        board: BOARD,
        seq: 0,
        state,
        locks,
        presence: [],
      });
    }
  });
  return { client, server };
}

/**
 * Opens a connection to a fake server holding `locks`, counting the lock events it raises.
 */
async function open(locks: readonly LockDetails[]) {
  const { client, server } = fakeServer(locks);
  let events = 0;
  const connection = await BoardConnection.open(BOARD, client, "Tester", {
    changed: () => {},
    locksChanged: () => events++,
    closed: () => {},
  });
  const send = async (message: unknown) => {
    server.send(message);
    for (let round = 0; round < 5; round++) await null;
  };
  return { connection, send, events: () => events };
}

Deno.test("board connection locks: the whole table from subscribing, then each change applied", async () => {
  const { connection, send, events } = await open([lock("a"), lock("b")]);
  assertEquals(connection.locks.map((entry) => entry.block), ["a", "b"]);
  await send({ type: "locks", board: BOARD, set: [lock("c")], released: ["a"] });
  assertEquals(connection.locks.map((entry) => entry.block), ["b", "c"]);
  await send({ type: "locks", board: BOARD, set: [], released: ["b", "c", "never"] });
  assertEquals(connection.locks, []);
  assertEquals(events(), 2);
  connection.close();
});

Deno.test("board connection locks: hostile: a change the build cannot read closes the connection", async () => {
  const { connection, send } = await open([lock("a")]);
  // The whole-table shape of an older server is not this protocol's.
  await send({ type: "locks", board: BOARD, locks: [lock("z")] });
  assertEquals(connection.closed, true);
  assertEquals(connection.locks.map((entry) => entry.block), ["a"], "nothing half applied");
});

Deno.test("board connection locks: hostile: blocks named like inherited properties stay ordinary", async () => {
  const { connection, send } = await open([]);
  await expectPrototypeUntouched(async () => {
    await send({ type: "locks", board: BOARD, set: PROTOTYPE_WORDS.map(lock), released: [] });
    assertEquals(connection.locks.length, new Set(PROTOTYPE_WORDS).size);
    await send({ type: "locks", board: BOARD, set: [], released: [...PROTOTYPE_WORDS] });
    assertEquals(connection.locks, []);
  });
  connection.close();
});
