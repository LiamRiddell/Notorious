/**
 * @module
 * Revoking an agent ends its sessions (#841). `McpGateway.closeAgents` ends every session whose
 * agent the host picks, by name and by the vault its scope names, closing its board connections
 * (which releases its locks), and the endpoint's `closeAgents` does the same through HTTP, so the
 * agent's next request is told to initialize again and its event stream ends. Boundary: no
 * sessions, none picked, all picked, a scope with no vault. Hostile: a pick that throws ends
 * none, names like prototype members, and look-alike names the host does not pick.
 */
import { routeErrorLog } from "@notorious/validation/errorReports";
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import {
  AgentSession,
  ConnectionError,
  type McpEndpoint,
  McpGateway,
  type Scope,
  serveMcp,
  type SessionAgent,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const WORK = "01JB8Q00000000000000000WRK";
const PRIVATE = "01JB8Q00000000000000000PRV";

/**
 * The type and id of what a connection sends, read as the fake board needs them.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board that welcomes and subscribes each connection and counts those closed: a closed
 * connection is how the board lets go of the writer's locks.
 */
function fakeBoard() {
  const counts = { connects: 0, closes: 0 };
  const connect = (): Transport => {
    counts.connects++;
    const [server, client] = inProcessPair();
    server.onClose(() => counts.closes++);
    server.onMessage((raw) => {
      // A hello is welcomed and a subscribe answered with an empty board.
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
      }
    });
    return client;
  };
  return { connect, counts };
}

/**
 * A scope over every board of `vault`, or of the vault on screen when it is null.
 */
function scopeIn(vault: string | null): Scope {
  return vault === null
    ? { readOnly: false, boards: "all" }
    : { readOnly: false, boards: "all", vault };
}

/**
 * A gateway on a fake board, and a way to start a session for an agent.
 */
function setUp() {
  const board = fakeBoard();
  const gateway = new McpGateway({ boards: { list: () => [] }, connect: board.connect });
  let next = 0;
  const start = (name: string, vault: string | null = WORK): AgentSession => {
    const request = { id: next++, method: "initialize", params: {} };
    const { session } = gateway.initialize({ name, scope: scopeIn(vault) }, request);
    assert(session instanceof AgentSession);
    return session;
  };
  return { gateway, board, start };
}

/**
 * Picks the agents named `name` working in `vault`.
 */
const named = (name: string, vault: string = WORK) => (agent: SessionAgent) =>
  agent.name === name && agent.vault === vault;

Deno.test("closeAgents: ends the picked agent's sessions and leaves the others", async () => {
  const { gateway, start } = setUp();
  const scout = start("Scout");
  const again = start("Scout");
  const other = start("Other");
  assertEquals(await gateway.closeAgents(named("Scout")), 2);
  assertEquals(gateway.size, 1);
  assertEquals(gateway.session(scout.id), undefined);
  assertEquals(gateway.session(again.id), undefined);
  assertEquals(gateway.session(other.id), other);
});

Deno.test("closeAgents: the ended session's board connections close, and it opens no more", async () => {
  const { gateway, board, start } = setUp();
  const scout = start("Scout");
  await scout.connection(BOARD);
  assertEquals(board.counts, { connects: 1, closes: 0 });
  await gateway.closeAgents(named("Scout"));
  assertEquals(board.counts, { connects: 1, closes: 1 }, "the board let go of its locks");
  await assertRejects(() => scout.connection(BOARD), ConnectionError);
  assertEquals(board.counts.connects, 1);
});

Deno.test("closeAgents: the host hears of each session that ends, once", async () => {
  const { gateway, start } = setUp();
  const ended: string[] = [];
  gateway.onClosed((session) => ended.push(session.id));
  const scout = start("Scout");
  await gateway.closeAgents(named("Scout"));
  assertEquals(await gateway.closeAgents(named("Scout")), 0, "nothing left to end");
  assertEquals(ended, [scout.id]);
});

Deno.test("closeAgents: a listener that throws is logged, and the others still hear", async () => {
  const { gateway, start } = setUp();
  const ended: string[] = [];
  gateway.onClosed(() => {
    throw new Error("a broken listener");
  });
  gateway.onClosed((session) => ended.push(session.id));
  const scout = start("Scout");
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    await gateway.closeAgents(named("Scout"));
  } finally {
    unroute();
  }
  assertEquals(ended, [scout.id]);
  assertEquals(lines.map((line) => JSON.parse(line).error.code), ["unexpected"]);
});

Deno.test("closeAgents: the pick sees each agent's name and vault", async () => {
  const { gateway, start } = setUp();
  start("Scout", WORK);
  start("Scout", PRIVATE);
  start("Scout", null);
  const seen: SessionAgent[] = [];
  await gateway.closeAgents((agent) => {
    seen.push(agent);
    return false;
  });
  assertEquals(seen, [
    { name: "Scout", vault: WORK, agent: null },
    { name: "Scout", vault: PRIVATE, agent: null },
    { name: "Scout", vault: null, agent: null },
  ]);
  assertEquals(await gateway.closeAgents(named("Scout", PRIVATE)), 1, "only the other vault's");
  assertEquals(gateway.size, 2);
});

Deno.test("closeAgents: boundary: no sessions, none picked, and all picked", async () => {
  const { gateway, start } = setUp();
  assertEquals(await gateway.closeAgents(() => true), 0);
  start("Scout");
  start("Other");
  assertEquals(await gateway.closeAgents(() => false), 0);
  assertEquals(gateway.size, 2);
  assertEquals(await gateway.closeAgents(() => true), 2);
  assertEquals(gateway.size, 0);
});

Deno.test("closeAgents: hostile: a pick that fails ends no session", async () => {
  const { gateway, start } = setUp();
  start("Scout");
  start("Other");
  let calls = 0;
  const failing = (agent: SessionAgent) => {
    calls++;
    if (agent.name === "Other") throw new Error("broken pick");
    return true;
  };
  await assertRejects(() => gateway.closeAgents(failing), Error, "broken pick");
  assertEquals(calls, 2);
  assertEquals(gateway.size, 2, "the pick failed before any session ended");
  assertThrows(() => failing({ name: "Other", vault: null, agent: null }));
});

Deno.test("closeAgents: hostile: agents named like prototype members, and look-alikes, end only when picked", async () => {
  await expectPrototypeUntouched(async () => {
    const { gateway, start } = setUp();
    for (const word of PROTOTYPE_WORDS) start(word);
    // A Cyrillic letter and a zero digit make names that look like Scout and are not; a hidden
    // zero-width space is cleaned out of the name, so that one is Scout.
    const lookAlikes = ["\u0405cout", "Sc0ut"];
    for (const name of lookAlikes) start(name);
    const hidden = start("Sc\u200Bout");
    assertEquals(hidden.name, "Scout");
    const scout = start("Scout");
    assertEquals(await gateway.closeAgents(named("Scout")), 2);
    assertEquals(gateway.session(hidden.id), undefined);
    assertEquals(gateway.session(scout.id), undefined);
    assertEquals(gateway.size, PROTOTYPE_WORDS.length + lookAlikes.length);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(await gateway.closeAgents(named(word)), 1, word);
    }
    assertEquals(gateway.size, lookAlikes.length);
  });
});

/**
 * Posts one JSON-RPC message, answering the status and the session id the answer names.
 */
async function post(
  endpoint: McpEndpoint,
  message: unknown,
  session: string | null = null,
): Promise<{ status: number; session: string | null }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (session !== null) headers["mcp-session-id"] = session;
  const response = await fetch(endpoint.url, {
    method: "POST",
    headers,
    body: JSON.stringify(message),
  });
  await response.body?.cancel();
  return { status: response.status, session: response.headers.get("mcp-session-id") };
}

/**
 * Starts a session over HTTP for a client named `name`, answering its id.
 */
async function connect(endpoint: McpEndpoint, name: string): Promise<string> {
  const params = { protocolVersion: "2025-06-18", clientInfo: { name } };
  const { session } = await post(endpoint, { jsonrpc: "2.0", id: 1, method: "initialize", params });
  assert(session !== null, `${name} was let in`);
  return session;
}

Deno.test("endpoint: a revoked agent's next request is told to initialize again, and its stream ends", async () => {
  const gateway = new McpGateway({ boards: { list: () => [] }, connect: fakeBoard().connect });
  const endpoint = serveMcp({
    gateway,
    access: (_token, client) => ({ name: client.name, scope: scopeIn(WORK) }),
    port: 0,
  });
  try {
    const scout = await connect(endpoint, "Scout");
    const other = await connect(endpoint, "Other");
    const stream = await fetch(endpoint.url, {
      headers: { accept: "text/event-stream", "mcp-session-id": scout },
    });
    assertEquals(stream.status, 200);
    assertEquals(await endpoint.closeAgents(named("Scout")), 1);
    // The stream the agent was reading ends with its session.
    const body = await stream.text();
    assertEquals(body.includes("event: message"), false);
    const ping = { jsonrpc: "2.0", id: 2, method: "ping" };
    assertEquals((await post(endpoint, ping, scout)).status, 404);
    assertEquals((await post(endpoint, ping, other)).status, 200, "another agent works on");
  } finally {
    await endpoint.close();
  }
});
