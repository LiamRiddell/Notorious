/**
 * A refusal from a tool that advertises an `outputSchema`, as an outside MCP client is sent it.
 * The official MCP clients check any `structuredContent` against the tool's `outputSchema`, even
 * on an error result, and throw "does not match the tool's output schema" in place of showing the
 * refusal. So over HTTP such a refusal is sent as its text alone, while a tool with no
 * `outputSchema` keeps the refusal's structured fields, and the gateway's own answer, which the
 * built-in agent reads, keeps them for every tool.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { inProcessPair } from "@notorious/protocol";
import { type Access, AgentSession, McpGateway, serveMcp } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";

/**
 * An agent that may use one board, and not the one these calls name.
 */
const ELSEWHERE: Access = { name: "Scout", scope: { readOnly: false, boards: [OTHER] } };

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A gateway whose boards never answer: every call here is refused before it reaches one.
 */
function newGateway(): McpGateway {
  return new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => inProcessPair()[1],
    find: () => Promise.resolve({ ids: [], total: 0 }),
  });
}

/**
 * Posts one JSON-RPC message to the endpoint, answering its result.
 */
async function post(
  url: string,
  message: unknown,
  headers: Record<string, string> = {},
): Promise<{ result: Record<string, unknown>; session: string | null }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(message),
  });
  const body: unknown = await response.json();
  assert(isRecord(body) && isRecord(body["result"]), "the answer has a result");
  return { result: body["result"], session: response.headers.get("mcp-session-id") };
}

/**
 * Starts an endpoint, connects an agent, and calls `name` as it.
 */
async function callOverHttp(name: string, args: unknown): Promise<Record<string, unknown>> {
  const gateway = newGateway();
  const endpoint = serveMcp({ gateway, access: () => ELSEWHERE, port: 0 });
  try {
    const started = await post(endpoint.url, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", clientInfo: { name: "Scout" } },
    });
    assert(started.session !== null);
    const call = {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name, arguments: args },
    };
    return (await post(endpoint.url, call, { "mcp-session-id": started.session })).result;
  } finally {
    await endpoint.close();
  }
}

Deno.test("over HTTP, a refusal from a tool with an output schema carries no structured content", async () => {
  const result = await callOverHttp("board_find", { board: BOARD, query: "a" });
  assertEquals(result["isError"], true);
  assert(!("structuredContent" in result), "the field is not sent at all");
  const meta = result["_meta"];
  assert(isRecord(meta) && isRecord(meta["notorious/refusal"]), "its fields ride in _meta");
  assertEquals(meta["notorious/refusal"]["code"], "not_allowed");
  const content = result["content"];
  assert(Array.isArray(content) && isRecord(content[0]));
  assertStringIncludes(String(content[0]["text"]), "Refused (not_allowed)");
});

Deno.test("over HTTP, a refusal from a tool with no output schema keeps its structured fields", async () => {
  const result = await callOverHttp("board_block_add", {
    board: BOARD,
    block: { id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 100 },
  });
  assertEquals(result["isError"], true);
  const structured = result["structuredContent"];
  assert(isRecord(structured));
  assertEquals(structured["code"], "not_allowed");
});

Deno.test("the gateway's own answer keeps the structured fields of every refusal", async () => {
  const gateway = newGateway();
  const { session } = gateway.initialize(ELSEWHERE, {
    id: 1,
    method: "initialize",
    params: { clientInfo: { name: "Scout" } },
  });
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id: 2,
      method: "tools/call",
      params: { name: "board_find", arguments: { board: BOARD, query: "a" } },
    },
  });
  assert(response !== null && "result" in response && isRecord(response.result));
  const structured = response.result["structuredContent"];
  assert(isRecord(structured), "the built-in agent reads the refusal's code");
  assertEquals(structured["code"], "not_allowed");
  await gateway.closeAll();
});
