/**
 * Script sessions through the gateway (ADR-0413 decision 16, #1776), end to end with the gateway in
 * front of a collaboration server as the core runs them: `notorious_run` with `session: true`
 * keeps a script's top-level variables for the next run of the same MCP session, never for another
 * MCP session of the same key; closing the session, revoking the key or moving it to tools mode
 * ends it; a changed scope ends it; a failed run ends it; a preview keeps none. The answer says
 * what became of the session.
 */
import { assert, assertEquals } from "@std/assert";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, CodeModeRunner, McpGateway, type Scope } from "@notorious/mcp-gateway";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000CS1";
const WRITER: Scope = { readOnly: false, boards: "all" };
const AGENT = "0123456789abcdef";

/**
 * Whether `value` is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with one board, a gateway whose scripts run in isolates of a runner this test closes,
 * and a maker of sessions in Code Mode.
 */
function setUp() {
  // One board with one note, open on a server as the core opens it.
  const server = new CollaborationServer();
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  board.commit();
  server.openBoard(BOARD, board);
  const runner = new CodeModeRunner(() => new IsolateLoader({ spare: false }));
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }] },
    connect: inProcessConnect(server),
    codeMode: runner,
  });
  let nextId = 10;
  // A session in Code Mode, started as the core starts an agent's.
  const open = (scope: Scope = WRITER, agent = AGENT) => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
    const made = gateway.initialize({ scope, mcpMode: "code", agent }, start);
    assert(made.session instanceof AgentSession);
    gateway.attach(made.session, () => {});
    return made.session;
  };
  // One run request's whole result, from the gateway as an agent reaches it.
  const raw = async (session: AgentSession, args: Record<string, unknown>) => {
    const response = await gateway.handle(session, {
      kind: "request",
      request: {
        id: nextId++,
        method: "tools/call",
        params: { name: "notorious_run", arguments: args },
      },
    });
    assert(response !== null && "result" in response, JSON.stringify(response));
    assert(isRecord(response.result));
    return response.result;
  };
  const call = async (session: AgentSession, args: Record<string, unknown>) => {
    const content = (await raw(session, args))["structuredContent"];
    return isRecord(content) ? content : {};
  };
  const close = async () => {
    await gateway.closeAll();
    await runner.close();
    server.close();
  };
  return { gateway, runner, open, call, raw, close };
}

/**
 * The session report of an answer.
 */
function reportOf(answer: Record<string, unknown>): unknown {
  return answer["session"];
}

Deno.test("a run that asks for a session keeps its top-level variables for the next run of the conversation", async () => {
  const { open, call, close } = setUp();
  try {
    const agent = open();
    const first = await call(agent, {
      session: true,
      script: `const board = notorious.board("${BOARD}");
        const { created } = await board.block.add({ block: { id: "n1", kind: "note", x: 0, y: 300, w: 160, h: 160, text: "one" } });
        const made: string = created[0];
        let runs = 1;`,
    });
    assertEquals(first["ok"], true, JSON.stringify(first));
    assertEquals(reportOf(first), { continued: false, kept: true });
    const second = await call(agent, {
      session: true,
      script:
        "runs += 1; return { made, runs, again: (await board.block.read({ ids: [made] })).blocks.length };",
    });
    assertEquals(second["returned"], { made: "n1", runs: 2, again: 1 });
    assertEquals(reportOf(second), { continued: true, kept: true });
    // A run that does not ask runs as one-run script and leaves the session as it was.
    const plain = await call(agent, {
      // Read through globalThis, since the type check refuses a name the run never declared.
      script: "return typeof (globalThis as Record<string, unknown>)['made']",
    });
    assertEquals(plain["returned"], "undefined");
    assertEquals(plain["session"], undefined);
    const third = await call(agent, { session: true, script: "return runs" });
    assertEquals(third["returned"], 2);
  } finally {
    await close();
  }
});

Deno.test("another conversation of the same key never reaches a session", async () => {
  const { open, call, close } = setUp();
  try {
    const first = open();
    const second = open();
    await call(first, { session: true, script: "const secret = 'mine';" });
    const other = await call(second, { session: true, script: "return typeof secret" });
    assertEquals(other["returned"], "undefined");
    assertEquals(reportOf(other), { continued: false, kept: true });
    const mine = await call(first, { session: true, script: "return secret" });
    assertEquals(mine["returned"], "mine");
  } finally {
    await close();
  }
});

Deno.test("a failed run ends the session and says so, and a preview keeps none", async () => {
  const { open, call, raw, close } = setUp();
  try {
    const agent = open();
    await call(agent, { session: true, script: "const x = 1;" });
    const failed = await call(agent, {
      session: true,
      script: "const y = 2; throw new Error('no');",
    });
    assertEquals(failed["ok"], false);
    assertEquals(reportOf(failed), { continued: true, kept: false, ended: "failed" });
    const next = await call(agent, { session: true, script: "return typeof x" });
    assertEquals(next["returned"], "undefined");
    // A preview applies nothing, so what it would hold would never match the board: refused.
    const preview = await raw(agent, { session: true, preview: true, script: "const z = 1;" });
    assertEquals(preview["isError"], true);
    assertEquals(JSON.stringify(preview).includes("keeps no session"), true);
    // The session the failed run left behind was a new one, and the preview did not touch it.
    const after = await call(agent, { session: true, script: "return typeof z" });
    assertEquals(after["returned"], "undefined");
    assertEquals(reportOf(after), { continued: true, kept: true });
  } finally {
    await close();
  }
});

Deno.test("a changed scope ends the session: the next run is told, and its variables are gone", async () => {
  const { open, call, close } = setUp();
  try {
    const agent = open();
    await call(agent, { session: true, script: "const held = 'board data';" });
    agent.widen({ readOnly: false, boards: [BOARD] });
    const next = await call(agent, { session: true, script: "return typeof held" });
    assertEquals(next["returned"], "undefined");
    assertEquals(reportOf(next), { continued: false, kept: true, ended: "scope" });
  } finally {
    await close();
  }
});

Deno.test("ending the conversation, revoking the key and moving it to tools mode end its sessions", async () => {
  const { gateway, runner, open, call, close } = setUp();
  try {
    const closing = open();
    await call(closing, { session: true, script: "const x = 1;" });
    assertEquals(runner.loader().sessions, 1);
    await gateway.close(closing);
    assertEquals(runner.loader().sessions, 0);

    const revoked = open(WRITER, "feedfeedfeedfeed");
    await call(revoked, { session: true, script: "const x = 1;" });
    assertEquals(runner.loader().sessions, 1);
    assertEquals(await gateway.closeAgents((agent) => agent.agent === "feedfeedfeedfeed"), 1);
    assertEquals(runner.loader().sessions, 0);

    const moved = open(WRITER, "beefbeefbeefbeef");
    await call(moved, { session: true, script: "const x = 1;" });
    assertEquals(runner.loader().sessions, 1);
    assertEquals(gateway.setAgentMode("beefbeefbeefbeef", "tools"), 1);
    assertEquals(runner.loader().sessions, 0);
  } finally {
    await close();
  }
});

Deno.test("hostile: a script cannot reach another session's variables or the session's own plumbing", async () => {
  const { open, call, close } = setUp();
  try {
    const mine = open();
    const theirs = open(WRITER, "cafecafecafecafe");
    await call(theirs, { session: true, script: "const theirSecret = 'theirs';" });
    const probe = await call(mine, {
      session: true,
      script: `const seen = [typeof theirSecret, typeof __call, typeof __done, typeof Deno];
        const attempt = (() => { try { return (0, eval)("typeof theirSecret"); } catch (error) { return "refused"; } })();
        return { seen, attempt };`,
    });
    assertEquals(probe["returned"], {
      seen: ["undefined", "undefined", "undefined", "undefined"],
      attempt: "refused",
    });
  } finally {
    await close();
  }
});
