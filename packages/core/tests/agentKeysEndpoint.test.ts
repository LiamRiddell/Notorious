/**
 * @module
 * Agent keys through the real HTTP endpoint (#1558, ADR-0361): a connection is let in by its key
 * and named by it whatever its client reports, a forged, truncated, oversized or revoked key is
 * answered 401 with its reason, revoking cuts the live session, command groups narrow the tools,
 * and an agent mints through its tools only keys narrower than its own.
 */
// Every plugin owns its commands in its own model entry, joined as the app joins them, so a
// command group finds its plugin's commands.
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import type { AgentPermissions } from "@notorious/protocol";
import { MemoryAppState } from "@notorious/vault";
import { inProcessConnect, startAgentEndpoint } from "../src/agents.ts";
import { AgentKeys, keyedVaultRunner, PERSON } from "../src/agentKeys.ts";
import { AgentKeyStore, type KeptAgent } from "../src/agentKeyStore.ts";
import type { AgentTreeEntry } from "../src/agentPermissions.ts";

const VAULT = "01JB8Q0000000000000000VAT1";
const TRIP = "01JB8Q00000000000000000BRD";
const NOTES = "01JB8Q00000000000000000NTS";

const TREE: readonly AgentTreeEntry[] = [
  { kind: "project", id: "1@1", parent: null, documentId: null },
  { kind: "board", id: "3@1", parent: "1@1", documentId: TRIP },
  { kind: "board", id: "5@1", parent: null, documentId: NOTES },
];

const WHOLE: AgentPermissions = { reach: "vault", write: true };

/**
 * Two boards, agent keys in memory, and the endpoint in front of them on a free port.
 */
function start() {
  const server = new CollaborationServer();
  server.openBoard(TRIP, Board.create());
  server.openBoard(NOTES, Board.create());
  const store = new AgentKeyStore(new MemoryAppState());
  let endpoint: ReturnType<typeof startAgentEndpoint> | null = null;
  const keys = new AgentKeys(store, {
    entries: () => Promise.resolve(TREE),
    sessions: () => endpoint,
  });
  endpoint = startAgentEndpoint({
    connect: inProcessConnect(server),
    boards: { list: () => [{ id: TRIP, name: "Trip" }, { id: NOTES, name: "Notes" }] },
    vault: keyedVaultRunner(keys, { runAgentCommand: () => Promise.resolve(null) }),
    access: (token) => keys.access(token),
    port: 0,
  });
  const open = endpoint;
  const stop = async () => {
    await open.close();
    server.close();
  };
  return { endpoint: open, keys, store, stop };
}

/**
 * Posts one JSON-RPC message with `key`, and the session when there is one.
 */
async function post(
  url: string,
  key: string | null,
  session: string | null,
  body: unknown,
): Promise<Response> {
  return await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(key === null ? {} : { authorization: `Bearer ${key}` }),
      ...(session === null ? {} : { "mcp-session-id": session }),
    },
    body: JSON.stringify(body),
  });
}

/**
 * Starts a session with `key`, its client claiming to be `claimed`: the session id, or the
 * refusal's status and text.
 */
async function initialize(
  url: string,
  key: string | null,
  claimed = "Claims to be someone else",
): Promise<{ session: string | null; status: number; text: string }> {
  const response = await post(url, key, null, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: claimed } },
  });
  return {
    session: response.headers.get("mcp-session-id"),
    status: response.status,
    text: await response.text(),
  };
}

/**
 * The next JSON-RPC id a call sends, so no two calls share one.
 */
let nextId = 10;

/**
 * Calls a tool in a session and answers the JSON-RPC reply's text.
 */
async function call(
  url: string,
  key: string,
  session: string,
  name: string,
  args: unknown = {},
): Promise<{ status: number; text: string }> {
  const response = await post(url, key, session, {
    jsonrpc: "2.0",
    id: nextId++,
    method: name === "tools/list" ? "tools/list" : "tools/call",
    params: name === "tools/list" ? {} : { name, arguments: args },
  });
  return { status: response.status, text: await response.text() };
}

/**
 * A new agent's key, moved to one tool per command: these tests are about that mode's tools, and a
 * new agent starts in Code Mode (ADR-0490 addendum).
 */
async function toolsKey(
  store: AgentKeyStore,
  name: string,
  permissions: AgentPermissions,
): Promise<{ agent: KeptAgent; key: string }> {
  const made = await store.create(VAULT, name, permissions);
  const agent = await store.setMcpMode(made.agent.id, VAULT, "tools");
  return { agent, key: made.key };
}

Deno.test("agent keys: a key lets its agent in under its own name, never the one it claims", async () => {
  const { endpoint, store, stop } = start();
  try {
    const { key } = await toolsKey(store, "Scout", WHOLE);
    const started = await initialize(endpoint.url, key, "Research agent (built-in agent)");
    assertEquals(started.status, 200);
    const session = started.session ?? "";
    const listed = await call(endpoint.url, key, session, "board_list");
    assert(listed.text.includes("Trip") && listed.text.includes("Notes"));
    const added = await call(endpoint.url, key, session, "board_block_add", {
      board: TRIP,
      block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "Hello" },
    });
    assert(!added.text.includes("isError"), added.text.slice(0, 200));
    // The writer the board hears of is the agent the key names.
    const people = await post(endpoint.url, key, session, {
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: `notorious://boards/${TRIP}/activity` },
    });
    const seen = await people.text();
    assert(seen.includes("Scout") && !seen.includes("Research agent"), seen.slice(0, 300));
  } finally {
    await stop();
  }
});

Deno.test("agent keys: a missing, forged, truncated or oversized key is refused 401 by name", async () => {
  const { endpoint, store, stop } = start();
  try {
    const { key } = await store.create(VAULT, "Scout", WHOLE);
    const cases: [string | null, string][] = [
      [null, "missing_key"],
      ["not-a-key", "malformed_key"],
      [key.slice(0, -1), "malformed_key"],
      [key.slice(0, -1) + (key.endsWith("0") ? "1" : "0"), "unknown_key"],
      [`notorious_${"a".repeat(16)}_${"b".repeat(64)}`, "unknown_key"],
    ];
    for (const [given, code] of cases) {
      const refused = await initialize(endpoint.url, given);
      assertEquals(refused.status, 401, String(given));
      assert(refused.text.startsWith(`${code}:`), refused.text);
      assert(given === null || !refused.text.includes(given), "the key is not echoed");
    }
    // A key past what a bearer header carries is no key at all.
    const huge = await initialize(endpoint.url, "a".repeat(10_000));
    assertEquals(huge.status, 401);
    assert(huge.text.startsWith("missing_key:"), huge.text);
  } finally {
    await stop();
  }
});

Deno.test("agent keys: revoking an agent cuts its live session, and its key is refused as revoked", async () => {
  const { endpoint, keys, store, stop } = start();
  try {
    const { agent, key } = await store.create(VAULT, "Scout", WHOLE);
    const started = await initialize(endpoint.url, key);
    const session = started.session ?? "";
    assertEquals((await call(endpoint.url, key, session, "board_list")).status, 200);
    await keys.run("vault.agent.revoke", { agent: agent.id }, VAULT, PERSON);
    // The session is gone mid-way: the next request is told to start again, and cannot.
    assertEquals((await call(endpoint.url, key, session, "board_list")).status, 404);
    const again = await initialize(endpoint.url, key);
    assertEquals(again.status, 401);
    assert(again.text.startsWith("revoked_key:"), again.text);
  } finally {
    await stop();
  }
});

Deno.test("agent keys: command groups narrow the tools an agent is offered and may call", async () => {
  const { endpoint, store, stop } = start();
  try {
    const { key } = await toolsKey(store, "Scout", { ...WHOLE, groups: ["core"] });
    const session = (await initialize(endpoint.url, key)).session ?? "";
    const tools = await call(endpoint.url, key, session, "tools/list");
    assert(tools.text.includes("board_block_add"));
    assert(!tools.text.includes("board_connector_add"), "connectors are another group");
    assert(!tools.text.includes("vault_agent_create"), "agents are another group");
    const connector = await call(endpoint.url, key, session, "board_connector_add", {
      board: TRIP,
      from: "a",
      to: "b",
    });
    assert(connector.text.includes("not_allowed"), connector.text.slice(0, 200));
    const batch = await call(endpoint.url, key, session, "board_batch", {
      board: TRIP,
      commands: [{ command: "board.connector.add", input: {} }],
    });
    // A command the core holds but the agent's groups leave out is not allowed; one the core does
    // not hold (a plugin that is off) would be missing (#1567).
    assert(batch.text.includes("not_allowed"), batch.text.slice(0, 200));
  } finally {
    await stop();
  }
});

Deno.test("agent keys: an agent mints through its tools only a key narrower than its own", async () => {
  const { endpoint, store, stop } = start();
  try {
    const { key } = await toolsKey(store, "Lead", { ...WHOLE, groups: ["core", "agents"] });
    const session = (await initialize(endpoint.url, key)).session ?? "";
    const wider = await call(endpoint.url, key, session, "vault_agent_create", {
      name: "Helper",
      permissions: WHOLE,
    });
    assert(wider.text.includes("isError"), wider.text.slice(0, 200));
    assertEquals((await store.list(VAULT)).length, 1);
    const narrower = await call(endpoint.url, key, session, "vault_agent_create", {
      name: "Helper",
      permissions: { reach: "boards", boards: [TRIP], write: false, groups: ["core"] },
    });
    assert(narrower.text.includes("notorious_"), narrower.text.slice(0, 200));
    assertEquals((await store.list(VAULT)).length, 2);
  } finally {
    await stop();
  }
});
