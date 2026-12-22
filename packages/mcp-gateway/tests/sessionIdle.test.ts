/**
 * How long a session lives (ADR-0665). After SESSION_IDLE_MS without a request it lets go of its
 * board connections, so its locks and presence go as they do when it ends, and lives on; with no
 * event stream open it ends after SESSION_END_MS. An open stream counts as the agent being there,
 * a full gateway makes room by ending the session away longest, a revoked key ends its sessions
 * at once however long they were idle, and a clock that moves never ends a session early or
 * keeps one for the hours it moved.
 */
import { assert, assertEquals } from "@std/assert";
import { inProcessPair, type Transport } from "@notorious/protocol";
import {
  AgentSession,
  MAX_AGENT_SESSIONS,
  McpGateway,
  SESSION_END_MS,
  SESSION_IDLE_MS,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const WHOLE = { readOnly: false, boards: "all" as const };

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A gateway on a clock the test moves, whose board answers every message and counts the
 * connections opened and closed.
 */
function setUp() {
  const clock = { now: 1_000 };
  const count = { opened: 0, closed: 0 };
  const connect = (): Transport => {
    const [server, client] = inProcessPair();
    count.opened++;
    server.onClose(() => count.closed++);
    // The board welcomes a hello, answers a subscribe with an empty state and every read.
    server.onMessage((raw) => {
      const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
      const type = isRecord(raw) && typeof raw["type"] === "string" ? raw["type"] : "?";
      if (type === "hello") {
        server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
      } else if (type === "subscribe") {
        const base = { id, board: BOARD, seq: 1 };
        server.send({
          type: "subscribed",
          ...base,
          state: new Uint8Array(),
          locks: [],
          presence: [],
        });
      } else {
        server.send({ type: "blocks", id, board: BOARD, seq: 1, blocks: [], connectors: [] });
      }
    });
    return client;
  };
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect,
    now: () => clock.now,
  });
  let ids = 0;
  const join = (agent = "one", mcpMode?: "tools" | "code") => {
    const { session } = gateway.initialize(
      { scope: WHOLE, agent, ...(mcpMode ? { mcpMode } : {}) },
      {
        id: ++ids,
        method: "initialize",
        params: { clientInfo: { name: agent } },
      },
    );
    assert(session instanceof AgentSession);
    gateway.attach(session, () => {});
    return session;
  };
  const read = (session: AgentSession) =>
    gateway.handle(session, {
      kind: "request",
      request: {
        id: ++ids,
        method: "tools/call",
        params: { name: "board_block_read", arguments: { board: BOARD } },
      },
    });
  return { clock, count, gateway, join, read };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

Deno.test("an idle session lets go of its connections after the idle time and lives on", async () => {
  const { clock, count, gateway, join, read } = setUp();
  const session = join();
  await read(session);
  assertEquals([count.opened, count.closed], [1, 0]);
  clock.now += SESSION_IDLE_MS - 1;
  gateway.sweep();
  await settle();
  assertEquals(count.closed, 0, "not yet idle");
  clock.now += 2;
  gateway.sweep();
  await settle();
  assertEquals([gateway.size, count.closed], [1, 1], "connections let go, session kept");
  // The agent's next call opens a connection again.
  const answer = await read(session);
  assert(answer !== null && "result" in answer);
  assertEquals(count.opened, 2);
  await gateway.closeAll();
});

Deno.test("a session ends after the end time, with or without a stream", () => {
  const { clock, gateway, join } = setUp();
  const away = join("away");
  const there = join("there");
  there.streaming = true;
  clock.now += SESSION_END_MS - 1;
  gateway.sweep();
  assertEquals(gateway.size, 2);
  clock.now += 2;
  gateway.sweep();
  assertEquals(gateway.session(away.id), undefined);
  assert(gateway.session(there.id) !== undefined, "an open stream keeps it");
  // Once its stream closes, the time away counts from then.
  gateway.streamClosed(there);
  clock.now += SESSION_END_MS - 1;
  gateway.sweep();
  assertEquals(gateway.size, 1);
  clock.now += 2;
  gateway.sweep();
  assertEquals(gateway.size, 0);
});

Deno.test("a full gateway ends the session away longest, and refuses when none is idle", async () => {
  const { clock, gateway, join } = setUp();
  const first = join("first");
  clock.now += 10;
  for (let index = 1; index < MAX_AGENT_SESSIONS; index++) join(`agent${index}`);
  assertEquals(gateway.size, MAX_AGENT_SESSIONS);
  const start = { id: 9_999, method: "initialize", params: {} };
  assertEquals(gateway.admits(), false, "everyone is active: no room");
  assertEquals(gateway.initialize({ scope: WHOLE }, start).session, undefined);
  clock.now += SESSION_IDLE_MS + 1;
  assert(gateway.admits(), "an idle session can make room");
  const joined = gateway.initialize({ scope: WHOLE }, start);
  assert(joined.session !== undefined);
  assertEquals(gateway.size, MAX_AGENT_SESSIONS);
  assertEquals(gateway.session(first.id), undefined, "the one away longest went first");
  await gateway.closeAll();
});

Deno.test("a full gateway never ends a session whose stream is open", async () => {
  const { clock, gateway, join } = setUp();
  for (let index = 0; index < MAX_AGENT_SESSIONS; index++) join(`agent${index}`).streaming = true;
  clock.now += SESSION_IDLE_MS + 1;
  assertEquals(gateway.admits(), false);
  await gateway.closeAll();
});

Deno.test("a revoked key ends its sessions at once, however long they were idle", async () => {
  const { clock, count, gateway, join, read } = setUp();
  const session = join("revoked");
  await read(session);
  clock.now += SESSION_IDLE_MS * 5;
  gateway.sweep();
  assertEquals(gateway.size, 1);
  assertEquals(await gateway.closeAgents((agent) => agent.agent === "revoked"), 1);
  assertEquals(gateway.size, 0);
  await settle();
  assertEquals(count.opened, 1);
});

Deno.test("a clock that moves back keeps no session longer, and one that jumps ahead ends it", () => {
  const { clock, gateway, join } = setUp();
  const session = join();
  clock.now -= 5 * SESSION_END_MS;
  gateway.sweep();
  assertEquals(gateway.size, 1);
  assert(session.lastActive <= clock.now, "the last request is never in the future");
  clock.now += SESSION_END_MS + 1;
  gateway.sweep();
  assertEquals(gateway.size, 0, "counted from the clock's own time, not the hours it moved");
});
