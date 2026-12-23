/**
 * Accepting a thread's work is for people (#4026): an agent, whatever its key reaches and in either
 * MCP mode, is never listed `vault_thread_accept`, is refused it by name with the reason when it
 * calls it for its own thread or another's, is refused it however its key changes while the
 * session is open, and never reaches the core with it; discarding its own work stays offered.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createPluginRegistry } from "@notorious/commands";
import { agentCommands } from "@notorious/mcp-code-mode";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import { AgentSession, McpGateway, type Scope, type VaultRunner } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A board server that answers any request with an empty board.
 */
function boardServer(board: string) {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
    const type = isRecord(raw) && typeof raw["type"] === "string" ? raw["type"] : "?";
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
    } else if (type === "subscribe") {
      const state = new Uint8Array();
      server.send({ type: "subscribed", id, board, seq: 0, state, locks: [], presence: [] });
    } else {
      server.send({ type: "blocks", id, board, seq: 1, blocks: [], connectors: [] });
    }
  });
  return client;
}

/**
 * What the core was asked to run, in order.
 */
interface Asked {
  readonly command: string;
  readonly input: unknown;
}

/**
 * A gateway whose vault runner records each command and answers an empty object, and a maker of
 * sessions in either mode with any scope.
 */
function setUp() {
  const host = new PluginHost({ everyPluginOn: true });
  const asked: Asked[] = [];
  const runner: VaultRunner = (command, input) => {
    asked.push({ command, input });
    return Promise.resolve({});
  };
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: {
      list: () => [{ id: BOARD, name: "Board" }, { id: OTHER, name: "Other" }],
    },
    connect: (board) => boardServer(board),
    vault: runner,
  });
  const open = (scope: Scope, mode: "code" | "tools", agent: string): AgentSession => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
    const { session } = gateway.initialize({ scope, mcpMode: mode, agent }, start);
    assert(session instanceof AgentSession);
    gateway.attach(session, () => {});
    return session;
  };
  return { gateway, asked, open };
}

let nextId = 10;

/**
 * One request's whole answer: its result and its error when it has one.
 */
async function request(
  gateway: McpGateway,
  session: AgentSession,
  method: string,
  params: unknown,
) {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method, params: isRecord(params) ? params : {} },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const error = response !== null && "error" in response ? response.error : undefined;
  return { result: isRecord(result) ? result : {}, error: isRecord(error) ? error : undefined };
}

/**
 * The names of the tools a session is listed.
 */
async function listed(gateway: McpGateway, session: AgentSession): Promise<string[]> {
  const { result } = await request(gateway, session, "tools/list", {});
  const tools = Array.isArray(result["tools"]) ? result["tools"] : [];
  return tools.map((tool) => (isRecord(tool) ? String(tool["name"]) : ""));
}

/**
 * Calls a tool, answering whether it was refused, its structured content and its text.
 */
async function call(gateway: McpGateway, session: AgentSession, name: string, args: unknown) {
  const { result, error } = await request(gateway, session, "tools/call", {
    name,
    arguments: args,
  });
  const content = result["structuredContent"];
  return {
    refused: error !== undefined || result["isError"] === true,
    code: isRecord(content) ? String(content["code"] ?? "") : "",
    text: JSON.stringify(result) + JSON.stringify(error ?? null),
  };
}

const WHOLE: Scope = { readOnly: false, boards: "all" };
const NARROW: Scope = { readOnly: false, boards: [BOARD] };
const READER: Scope = { readOnly: true, boards: "all" };
const REASON = "Accepting is for people";

Deno.test("an agent with a whole-vault key is not listed accept in either mode, and is listed discard in tools mode (#4026)", async () => {
  const { gateway, open } = setUp();
  const tools = await listed(gateway, open(WHOLE, "tools", "a1"));
  assert(!tools.includes("vault_thread_accept"));
  assert(tools.includes("vault_thread_discard"));
  const code = await listed(gateway, open(WHOLE, "code", "a2"));
  assert(!code.includes("vault_thread_accept"));
  // The typed API of Code Mode does not declare it either, so no script reaches it.
  const registry = createPluginRegistry(new PluginHost({ everyPluginOn: true }));
  const declared = agentCommands(registry.list()).map((command) => command.name);
  assert(!declared.includes("vault.thread.accept"));
  assert(declared.includes("vault.thread.discard"));
});

Deno.test("a call to accept, for its own thread or another's, is refused with the reason in both modes, and the core hears nothing (#4026)", async () => {
  const { gateway, asked, open } = setUp();
  const threads = ["t-own", "t-someone-elses", "../..", PROTOTYPE_WORDS[0] ?? "constructor", ""];
  for (const mode of ["tools", "code"] as const) {
    const session = open(WHOLE, mode, `b-${mode}`);
    for (const thread of threads) {
      const result = await call(gateway, session, "vault_thread_accept", { thread });
      assert(result.refused, `${mode} ${thread}`);
      if (mode === "tools") {
        assertEquals(result.code, "not_allowed");
        assertStringIncludes(result.text, REASON);
      } else {
        // In Code Mode the tool is not one of the set: it is unknown, which is a refusal too.
        assertStringIncludes(result.text, "unknown tool");
      }
    }
    // Hostile arguments too: no shape of input reaches the core.
    for (const args of [null, "x", 7, [], {}, { thread: { $ne: 1 } }]) {
      const result = await call(gateway, session, "vault_thread_accept", args);
      assert(result.refused && result.code !== "rate_limited");
    }
  }
  assertEquals(asked, []);
});

Deno.test("a read only key and a key of some boards are refused accept with the same reason (#4026)", async () => {
  const { gateway, asked, open } = setUp();
  for (const scope of [READER, NARROW]) {
    const session = open(scope, "tools", `c-${scope.readOnly}`);
    const result = await call(gateway, session, "vault_thread_accept", { thread: "t-own" });
    assert(result.refused);
    assertEquals(result.code, "not_allowed");
    assertStringIncludes(result.text, REASON);
  }
  assertEquals(asked, []);
});

Deno.test("a key changed while the session is open never offers or allows accept (#4026)", async () => {
  const { gateway, asked, open } = setUp();
  const session = open(NARROW, "tools", "d1");
  assert(!(await listed(gateway, session)).includes("vault_thread_accept"));
  // The person lets it reach the whole vault, and then every command: still not accept.
  session.widen(WHOLE);
  const names = await listed(gateway, session);
  assert(!names.includes("vault_thread_accept"));
  assert(names.includes("vault_thread_discard"));
  const refused = await call(gateway, session, "vault_thread_accept", { thread: "t-own" });
  assert(refused.refused);
  assertStringIncludes(refused.text, REASON);
  assertEquals(asked, []);
  // Its own discard is the one it keeps, and it reaches the core as the person's own does.
  const discard = await call(gateway, session, "vault_thread_discard", { thread: "t-own" });
  assert(!discard.refused, discard.text);
  assertEquals(asked, [{ command: "vault.thread.discard", input: { thread: "t-own" } }]);
  // A key that goes the other way, to read only, is refused with the reason, not a fresh one.
  session.widen(READER);
  const reader = await call(gateway, session, "vault_thread_accept", { thread: "t-own" });
  assertStringIncludes(reader.text, REASON);
  assertEquals(asked.length, 1);
});
