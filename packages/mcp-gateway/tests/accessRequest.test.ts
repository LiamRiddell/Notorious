import { assert, assertEquals } from "@std/assert";
import { inProcessPair, type Transport } from "@notorious/protocol";
import {
  boolean,
  dictionary,
  fieldsOf,
  type Infer,
  list,
  number,
  optional,
  read,
  text,
  unknownValue,
} from "@notorious/validation";
import { type AccessRequest, AgentSession, McpGateway, type Scope } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";

/**
 * The part of a tool result these tests read.
 */
const TOOL_RESULT = fieldsOf({
  isError: optional(boolean()),
  structuredContent: optional(dictionary(unknownValue(), { max: 100 })),
});

/**
 * The tools a `tools/list` answer offers, by name.
 */
const TOOL_LIST = fieldsOf({ tools: list(fieldsOf({ name: text({ max: 200 }) }), { max: 500 }) });

/**
 * A board server that welcomes and refuses everything else: these tests never reach a board.
 */
function quietServer(): Transport {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const { id } = read(fieldsOf({ id: number({ min: 0, max: 1e9, whole: true }) }), raw);
    server.send({ type: "refused", id, code: "invalid", message: "", locks: [], retryAfter: null });
  });
  return client;
}

/**
 * A gateway whose person answers every access request with `answer`, and a session on it with
 * `scope`; the notifications the session's client is sent, and the requests the person saw.
 */
function setUp(scope: Scope, answer: Scope | null, offer = true) {
  const asked: { name: string; scope: Scope; reason: string | null }[] = [];
  const requestAccess: AccessRequest = (agent, reason) => {
    asked.push({ ...agent, reason });
    return Promise.resolve(answer);
  };
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }, { id: OTHER, name: "Work" }] },
    connect: quietServer,
    ...(offer ? { requestAccess } : {}),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  const sent: Record<string, unknown>[] = [];
  gateway.attach(session, (message) => sent.push({ ...message }));
  return { gateway, session, sent, asked };
}

/**
 * Each call's request id: ids are used once in a session, as JSON-RPC asks.
 */
let nextId = 10;

/**
 * Calls a tool and answers its result.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: unknown = {},
): Promise<Infer<typeof TOOL_RESULT>> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  assert(response !== null && "result" in response);
  return read(TOOL_RESULT, response.result);
}

/**
 * The names of the tools a session is offered.
 */
async function toolNames(gateway: McpGateway, session: AgentSession): Promise<string[]> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: 3, method: "tools/list", params: {} },
  });
  assert(response !== null && "result" in response);
  return read(TOOL_LIST, response.result).tools.map((tool) => tool.name);
}

Deno.test("access_request: allowed, the scope grows and the client is told its tools changed", async () => {
  const { gateway, session, sent, asked } = setUp(
    { readOnly: false, boards: [BOARD] },
    { readOnly: false, boards: "all" },
  );
  assert((await toolNames(gateway, session)).includes("access_request"));
  const result = await call(gateway, session, "access_request", {
    reason: "To file notes in Work",
  });
  assertEquals(result.isError, undefined);
  assertEquals(result.structuredContent, { readOnly: false, boards: "all" });
  assertEquals(asked, [{
    name: "Research",
    scope: { readOnly: false, boards: [BOARD] },
    reason: "To file notes in Work",
  }]);
  assertEquals(session.scope, { readOnly: false, boards: "all" });
  assert(session.mayUse(OTHER));
  assertEquals(sent, [{ jsonrpc: "2.0", method: "notifications/tools/list_changed" }]);
  // Reaching everything now, it is not offered the tool again.
  assert(!(await toolNames(gateway, session)).includes("access_request"));
  await gateway.closeAll();
});

Deno.test("access_request: refused, nothing changes and the agent is told why", async () => {
  const { gateway, session, sent } = setUp({ readOnly: true, boards: "all" }, null);
  const result = await call(gateway, session, "access_request");
  assertEquals(result.isError, true);
  assertEquals(result.structuredContent?.["code"], "not_allowed");
  assertEquals(session.scope, { readOnly: true, boards: "all" });
  assertEquals(sent, []);
  await gateway.closeAll();
});

Deno.test("access_request: an agent that reaches everything is refused without asking", async () => {
  const { gateway, session, asked } = setUp(
    { readOnly: false, boards: "all" },
    { readOnly: false, boards: "all" },
  );
  assert(!(await toolNames(gateway, session)).includes("access_request"));
  const result = await call(gateway, session, "access_request");
  assertEquals(result.structuredContent?.["code"], "not_allowed");
  assertEquals(asked, [], "the person is never asked");
  await gateway.closeAll();
});

Deno.test("access_request: hostile: a bad reason is refused before the person is asked", async () => {
  const { gateway, session, asked } = setUp({ readOnly: true, boards: [] }, null);
  const bad: unknown[] = [
    { reason: "x".repeat(201) },
    { reason: 7 },
    { reason: { toString: "x" } },
    { reason: "ok", scope: "all" },
    { __proto__: { reason: "x" }, constructor: 1 },
  ];
  for (const args of bad) {
    const result = await call(gateway, session, "access_request", args);
    assertEquals(result.isError, true, JSON.stringify(args));
  }
  assertEquals(asked, []);
  await gateway.closeAll();
});

Deno.test("access_request: without a way to ask the person, the tool is not there", async () => {
  const { gateway, session } = setUp({ readOnly: true, boards: [] }, null, false);
  assert(!(await toolNames(gateway, session)).includes("access_request"));
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: 4, method: "tools/call", params: { name: "access_request", arguments: {} } },
  });
  assert(response !== null && "error" in response, "an unknown tool is a protocol error");
  await gateway.closeAll();
});
