/**
 * @module
 * A board's connections resource (#531, ADR-0201): an agent reads the numbered connector events
 * the core keeps and follows the board with `resources/subscribe`, which sends
 * `notifications/resources/updated` when a batch arrives, within the session's own share. An
 * agent out of the board's scope, or whose vault does not hold it, is told nothing; a session
 * that leaves, unsubscribes or ends stops hearing; a core follower that throws harms no one.
 * Hostile: prototype words as board ids, a flood of batches, a follow racing the session's end.
 */
import { delay } from "@notorious/common";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type ConnectionsBatch, inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import {
  AgentSession,
  boardUri,
  ConnectionsFollow,
  type ConnectionsRunner,
  type ConnectionsSnapshot,
  McpGateway,
  type Scope,
} from "../module.ts";
import { readAddress, RESOURCE_TEMPLATES } from "../src/resources.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";

/**
 * A batch on `board` at change `seq` with `count` added connectors.
 */
function batch(seq: number, count = 1, board = BOARD): ConnectionsBatch {
  return {
    board,
    seq,
    events: Array.from({ length: count }, (_, at) => ({
      kind: "added" as const,
      connector: `c${seq}_${at}`,
    })),
    omitted: 0,
  };
}

const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board that welcomes and subscribes every connection.
 */
function connect(): Transport {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const { type, id } = read(SENT, raw);
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
    } else if (type === "subscribe") {
      server.send({
        type: "subscribed",
        id,
        board: BOARD,
        seq: 0,
        state: new Uint8Array(),
        locks: [],
        presence: [],
      });
    } else {
      server.send({ type: "done", id, seq: 1, locks: [] });
    }
  });
  return client;
}

/**
 * A runner standing in for the core: it holds events for the boards in `held`, counts the
 * followers it has, and can send a batch to them all.
 */
function fakeCore(held: readonly string[] = [BOARD]) {
  // What the core would hold: its followers, the stops it was given, and the vaults it was asked.
  const followers = new Set<(batch: ConnectionsBatch) => void>();
  const stopped: number[] = [];
  const asked: (string | null)[] = [];
  // A board it does not hold is answered null, as the core answers a board outside the vault.
  const runner: ConnectionsRunner = {
    read: (board, vault) => {
      asked.push(vault);
      const snapshot: ConnectionsSnapshot = {
        board,
        seq: 3,
        last: 2,
        events: [{ number: 1, kind: "added", connector: "ab" }, {
          number: 2,
          kind: "refused",
          connector: "bc",
          reason: "loop",
        }],
      };
      return Promise.resolve(held.includes(board) ? snapshot : null);
    },
    listen: (board, vault, listener) => {
      asked.push(vault);
      if (!held.includes(board)) return Promise.resolve(null);
      followers.add(listener);
      return Promise.resolve(() => {
        followers.delete(listener);
        stopped.push(stopped.length);
      });
    },
  };
  // Sends a batch to every follower, as the core's feed does.
  const send = (each: ConnectionsBatch) => {
    for (const follower of [...followers]) follower(each);
  };
  return { runner, followers, stopped, asked, send };
}

/**
 * A gateway on a fake board with a session, its notifications, and a way to ask.
 */
function setUp(
  core: ReturnType<typeof fakeCore> | null,
  scope: Scope = { readOnly: false, boards: "all" },
) {
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }, { id: OTHER, name: "Other" }] },
    connect,
    ...(core === null ? {} : { connections: core.runner }),
  });
  const start = { id: 0, method: "initialize", params: {} };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  const sent: Record<string, unknown>[] = [];
  gateway.attach(session, (message) => sent.push({ ...message }));
  let next = 1;
  const ask = (method: string, params: Record<string, unknown>) =>
    gateway.handle(session, { kind: "request", request: { id: next++, method, params } });
  return { gateway, session, sent, ask };
}

/**
 * Whether a response is a refusal.
 */
function failed(response: unknown): boolean {
  return JSON.stringify(response).includes('"error"');
}

const URI = boardUri(BOARD, "connections");

Deno.test("connections resource: the address is read, and listed as a template", () => {
  assertEquals(readAddress(URI), { board: BOARD, part: "connections" });
  assert(RESOURCE_TEMPLATES.some((each) => each.uriTemplate?.endsWith("/{board}/connections")));
  for (const bad of [`${URI}/`, `${URI}x`, `${URI}?a=1`, ` ${URI}`, `${URI}\n`]) {
    assertEquals(readAddress(bad), undefined, JSON.stringify(bad));
  }
});

Deno.test("connections resource: hostile: a board id that is a prototype word is no address", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(readAddress(`notorious://boards/${word}/connections`), undefined, word);
    }
  });
});

Deno.test("connections resource: an agent reads the numbered events of a board of its vault", async () => {
  const core = fakeCore();
  const { gateway, ask } = setUp(core, {
    readOnly: true,
    boards: "all",
    vault: "01JB8Q00000000000000000VLT",
  });
  const response = await ask("resources/read", { uri: URI });
  const text = JSON.stringify(response);
  assert(text.includes('\\"last\\":2') && text.includes('\\"number\\":2'), text);
  assert(text.includes("loop"));
  // The vault the agent's scope names is the one asked about.
  assertEquals(core.asked, ["01JB8Q00000000000000000VLT"]);
  await gateway.closeAll();
});

Deno.test("connections resource: an agent out of the board's scope is refused and the core is never asked", async () => {
  const core = fakeCore([BOARD, OTHER]);
  const { gateway, ask } = setUp(core, { readOnly: false, boards: [BOARD] });
  assert(failed(await ask("resources/read", { uri: boardUri(OTHER, "connections") })));
  assert(failed(await ask("resources/subscribe", { uri: boardUri(OTHER, "connections") })));
  assertEquals(core.asked, []);
  assertEquals(core.followers.size, 0);
  await gateway.closeAll();
});

Deno.test("connections resource: a board the vault does not hold is refused as unavailable", async () => {
  const core = fakeCore([]);
  const { gateway, ask, session } = setUp(core);
  assert(failed(await ask("resources/read", { uri: URI })));
  assert(failed(await ask("resources/subscribe", { uri: URI })));
  assertEquals(session.subscriptions.size, 0);
  await gateway.closeAll();
});

Deno.test("connections resource: a gateway without the core's events refuses by name", async () => {
  const { gateway, ask, session } = setUp(null);
  assert(JSON.stringify(await ask("resources/read", { uri: URI })).includes("not available"));
  assert(failed(await ask("resources/subscribe", { uri: URI })));
  assertEquals(session.subscriptions.size, 0);
  await gateway.closeAll();
});

Deno.test("connections resource: a batch sends a notification naming the change and the count", async () => {
  const core = fakeCore();
  const { gateway, ask, sent } = setUp(core);
  assert(!failed(await ask("resources/subscribe", { uri: URI })));
  core.send({ ...batch(5, 3), omitted: 7 });
  const [message] = sent;
  assertEquals(message?.["method"], "notifications/resources/updated");
  assertEquals(message?.["params"], {
    uri: URI,
    _meta: { "notorious/seq": 5, "notorious/events": 10 },
  });
  await gateway.closeAll();
});

Deno.test("connections resource: a flood of batches is a few merged notifications, the last change last", async () => {
  const core = fakeCore();
  const { gateway, ask, sent } = setUp(core);
  await ask("resources/subscribe", { uri: URI });
  for (let seq = 1; seq <= 500; seq++) core.send(batch(seq));
  assert(sent.length <= 10, `the burst is the most sent at once, got ${sent.length}`);
  await delay(250);
  assert(sent.length < 500);
  const last = sent.at(-1)?.["params"];
  assert(JSON.stringify(last).includes('"notorious/seq":500'));
  await gateway.closeAll();
});

Deno.test("connections resource: unsubscribing stops the core's follower and drops what was held", async () => {
  const core = fakeCore();
  const { gateway, ask, sent } = setUp(core);
  await ask("resources/subscribe", { uri: URI });
  for (let seq = 1; seq <= 50; seq++) core.send(batch(seq));
  const before = sent.length;
  await ask("resources/unsubscribe", { uri: URI });
  assertEquals(core.followers.size, 0);
  assertEquals(core.stopped.length, 1);
  await delay(250);
  assertEquals(sent.length, before, "nothing held is sent after the agent left");
  await gateway.closeAll();
});

Deno.test("connections resource: a session that ends mid-stream stops its followers and timers", async () => {
  const core = fakeCore();
  const { gateway, ask, session } = setUp(core);
  await ask("resources/subscribe", { uri: URI });
  for (let seq = 1; seq <= 50; seq++) core.send(batch(seq));
  await gateway.close(session);
  assertEquals(core.followers.size, 0);
  // Batches after the end reach no one.
  core.send(batch(51));
});

Deno.test("connections resource: following again replaces the follow, never doubling it", async () => {
  const core = fakeCore();
  const { gateway, ask, sent } = setUp(core);
  await ask("resources/subscribe", { uri: URI });
  await ask("resources/subscribe", { uri: URI });
  assertEquals(core.followers.size, 1);
  core.send(batch(1));
  assertEquals(sent.length, 1);
  await gateway.closeAll();
});

Deno.test("connections resource: a notification that cannot be sent never reaches the core", async () => {
  const core = fakeCore();
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect,
    connections: core.runner,
  });
  const { session } = gateway.initialize(
    { scope: { readOnly: false, boards: "all" } },
    { id: 0, method: "initialize", params: {} },
  );
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {
    throw new Error("the stream is gone");
  });
  await gateway.handle(session, {
    kind: "request",
    request: { id: 1, method: "resources/subscribe", params: { uri: URI } },
  });
  core.send(batch(1));
  await gateway.closeAll();
});

Deno.test("connections follow: sends within the share, holds the rest, and stops for good", async () => {
  const delivered: number[] = [];
  const follow = new ConnectionsFollow((each) => delivered.push(each.seq), Date.now, {
    burst: 2,
    perSecond: 20,
  });
  let stopped = 0;
  follow.attach(() => stopped++);
  for (let seq = 1; seq <= 10; seq++) follow.hear(batch(seq));
  assertEquals(delivered, [1, 2]);
  await delay(150);
  assertEquals(delivered.at(-1), 10, "the held batches arrive merged, the newest change last");
  follow.stop();
  follow.stop();
  assertEquals(stopped, 1);
  follow.hear(batch(11));
  assertEquals(delivered.at(-1), 10);
});

Deno.test("connections follow: attached after it was stopped, it ends the core's listener at once", () => {
  const follow = new ConnectionsFollow(() => {});
  follow.stop();
  let stopped = 0;
  follow.attach(() => stopped++);
  assertEquals(stopped, 1);
});
