/**
 * @module
 * Canceling a Code Mode run (ADR-0413 decision 15, #1775, security review M7), through the
 * gateway, a real isolate and the board actor. A run that never ends on its own (it idles to its
 * wall time) ends at once, applies nothing and frees its slot when the client sends
 * MCP's cancel notification naming its request, the session ends, the key is revoked, or the key's
 * MCP mode changes. Hostile: a cancel naming another request, a request that is not text or a
 * number, prototype words, nothing running, and a cancel sent twice.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import {
  AgentSession,
  CANCEL_NOTIFICATION,
  CodeModeRunner,
  McpGateway,
  type Scope,
} from "@notorious/mcp-gateway";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000CN1";
const WRITER: Scope = { readOnly: false, boards: "all" };
const AGENT = "0123456789abcdef";

/**
 * Whether `value` is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with one board, a gateway in front of it with isolates started per run, and the means
 * to open a session in Code Mode, start a run that does not return, and send what a client sends.
 */
function setUp() {
  const server = new CollaborationServer();
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  board.commit();
  server.openBoard(BOARD, board);
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }] },
    connect: inProcessConnect(server),
    codeMode: new CodeModeRunner(() => new IsolateLoader({ spare: false })),
  });
  // A session of one agent key, in Code Mode, attached so the gateway may notify it.
  const open = (agent = AGENT) => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
    const made = gateway.initialize({ scope: WRITER, mcpMode: "code", agent }, start);
    assert(made.session instanceof AgentSession);
    gateway.attach(made.session, () => {});
    return made.session;
  };
  // A run under request `id`: it adds a note, then waits for ever, so only a cancel ends it early.
  const start = (session: AgentSession, id: number, script = IDLE) =>
    gateway.handle(session, {
      kind: "request",
      request: {
        id,
        method: "tools/call",
        params: { name: "notorious_run", arguments: { script } },
      },
    });
  const cancel = (session: AgentSession, params: Record<string, unknown>) =>
    gateway.handle(session, {
      kind: "notification",
      notification: { method: CANCEL_NOTIFICATION, params },
    });
  const actor = () => {
    const found = server.board(BOARD);
    assert(found !== undefined);
    return found;
  };
  const close = async () => {
    await gateway.closeAll();
    server.close();
  };
  return { gateway, open, start, cancel, actor, close };
}

const IDLE =
  `await notorious.board("${BOARD}").block.add({ block: { id: "late", kind: "note", x: 0, y: 400, w: 160, h: 80, text: "late" } });
await new Promise(() => {});`;

/**
 * The structured content of a run's response.
 */
function structuredOf(response: Awaited<ReturnType<McpGateway["handle"]>>) {
  assert(response !== null && "result" in response, JSON.stringify(response));
  const result = response.result;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  return isRecord(content) ? content : {};
}

/**
 * Waits for the run to be under way: the isolate starts and its first call lands.
 */
function underWay(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 600));
}

/**
 * Whether the run ended with `codemode.canceled`, applying nothing, within a few seconds.
 */
async function endedCanceled(
  run: Promise<Awaited<ReturnType<McpGateway["handle"]>>>,
  actor: () => { seq: number; board: { hasBlock(id: string): boolean } },
  seq: number,
): Promise<void> {
  const waited = performance.now();
  const content = structuredOf(await run);
  assertFasterThan(performance.now() - waited, 10_000, "the run ended long after the cancel");
  assertEquals(content["ok"], false);
  const error = isRecord(content["error"]) ? content["error"] : {};
  assertEquals(error["code"], "codemode.canceled", JSON.stringify(content));
  assertEquals(actor().seq, seq);
  assertEquals(actor().board.hasBlock("late"), false);
}

Deno.test("run cancel: a cancel notification naming the request ends the run and applies nothing", async () => {
  const { open, start, cancel, actor, close } = setUp();
  try {
    const session = open();
    const seq = actor().seq;
    const run = start(session, 42);
    await underWay();
    assertEquals(await cancel(session, { requestId: 42, reason: "user" }), null);
    await endedCanceled(run, actor, seq);
    // The slot is free: the session runs again at once.
    const next = structuredOf(await start(session, 43, "return 1;"));
    assertEquals(next["returned"], 1, JSON.stringify(next));
  } finally {
    await close();
  }
});

Deno.test("run cancel: a cancel naming another request, or none, leaves the run going", async () => {
  const { open, start, cancel, actor, close } = setUp();
  try {
    const session = open();
    const seq = actor().seq;
    const run = start(session, 50);
    await underWay();
    const hostile: unknown[] = [
      51,
      "50",
      null,
      {},
      [50],
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 2,
      ...PROTOTYPE_WORDS,
    ];
    for (const requestId of hostile) await cancel(session, { requestId });
    await cancel(session, {});
    let ended = false;
    void run.then(() => (ended = true));
    await underWay();
    assertEquals(ended, false, "a cancel naming another request ended the run");
    // The right one still ends it, and a second cancel of the same request does nothing more.
    await cancel(session, { requestId: 50 });
    await cancel(session, { requestId: 50 });
    await endedCanceled(run, actor, seq);
  } finally {
    await close();
  }
});

Deno.test("run cancel: another session's run is not canceled by the same request id", async () => {
  const { open, start, cancel, actor, close } = setUp();
  try {
    const rae = open(AGENT);
    const sam = open("fedcba9876543210");
    const seq = actor().seq;
    const raeRun = start(rae, 7);
    const samRun = start(sam, 7);
    await underWay();
    await cancel(rae, { requestId: 7 });
    await endedCanceled(raeRun, actor, seq);
    let samEnded = false;
    void samRun.then(() => (samEnded = true));
    await underWay();
    assertEquals(samEnded, false);
    await cancel(sam, { requestId: 7 });
    await endedCanceled(samRun, actor, seq);
  } finally {
    await close();
  }
});

Deno.test("run cancel: a session that ends takes its run with it", async () => {
  const { gateway, open, start, actor, close } = setUp();
  try {
    const session = open();
    const seq = actor().seq;
    const run = start(session, 60);
    await underWay();
    await gateway.close(session);
    await endedCanceled(run, actor, seq);
  } finally {
    await close();
  }
});

Deno.test("run cancel: a revoked key ends its run, and another key's run goes on", async () => {
  const { gateway, open, start, cancel, actor, close } = setUp();
  try {
    const revoked = open(AGENT);
    const kept = open("fedcba9876543210");
    const seq = actor().seq;
    const run = start(revoked, 70);
    const other = start(kept, 71);
    await underWay();
    const ended = await gateway.closeAgents((agent) => agent.agent === AGENT);
    assertEquals(ended, 1);
    await endedCanceled(run, actor, seq);
    let otherEnded = false;
    void other.then(() => (otherEnded = true));
    await underWay();
    assertEquals(otherEnded, false);
    await cancel(kept, { requestId: 71 });
    await endedCanceled(other, actor, seq);
  } finally {
    await close();
  }
});

Deno.test("run cancel: a key moved out of Code Mode loses its run under way", async () => {
  const { gateway, open, start, actor, close } = setUp();
  try {
    const session = open();
    const seq = actor().seq;
    const run = start(session, 80);
    await underWay();
    assertEquals(gateway.setAgentMode(AGENT, "tools"), 1);
    await endedCanceled(run, actor, seq);
  } finally {
    await close();
  }
});

Deno.test("run cancel: nothing running is nothing to cancel, and a finished run is not canceled late", async () => {
  const { open, start, cancel, close } = setUp();
  try {
    const session = open();
    assertEquals(await cancel(session, { requestId: 1 }), null);
    const done = structuredOf(await start(session, 90, "return 5;"));
    assertEquals(done["returned"], 5);
    assertEquals(await cancel(session, { requestId: 90 }), null);
    const again = structuredOf(await start(session, 91, "return 6;"));
    assertEquals(again["returned"], 6);
  } finally {
    await close();
  }
});
