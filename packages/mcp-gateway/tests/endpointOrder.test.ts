/**
 * @module
 * The MCP endpoint checks who a request is from before it does work for it, and lets go of a
 * session however it ends (#795, #796, #798): a request naming a session is checked against it
 * before its body is read; a body nesting deeper than MAX_BODY_DEPTH is refused before it is
 * parsed (`nestsDeeperThan`); the person is asked about an agent only for an `initialize` the
 * gateway has room for; and a session swept as idle loses its token and its event stream.
 * Boundary: the depth limit exactly, brackets and escaped quotes inside strings, a full gateway.
 * Hostile: a 3.8 MB nested body with a session that is not one, prototype words as methods.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import {
  MAX_AGENT_SESSIONS,
  MAX_BODY_DEPTH,
  McpGateway,
  nestsDeeperThan,
  serveMcp,
  SESSION_END_MS,
} from "../module.ts";

Deno.test("nests deeper than: counts arrays and objects, not brackets in strings", () => {
  assertEquals(nestsDeeperThan('{"a":[1,{"b":2}]}', 3), false);
  assertEquals(nestsDeeperThan('{"a":[1,{"b":2}]}', 2), true);
  assertEquals(nestsDeeperThan('{"a":"[[[[[[{{{{"}', 1), false);
  assertEquals(
    nestsDeeperThan('{"a":"\\"[[[[\\\\"}', 1),
    false,
    "escaped quotes stay in the string",
  );
  assertEquals(nestsDeeperThan('["\\\\",[[]]]', 2), true, "an escaped backslash ends no string");
});

Deno.test("nests deeper than: boundary: exactly the limit, one past, and text that is no JSON", () => {
  const at = (depth: number) => "[".repeat(depth) + "]".repeat(depth);
  assertEquals(nestsDeeperThan(at(MAX_BODY_DEPTH), MAX_BODY_DEPTH), false);
  assertEquals(nestsDeeperThan(at(MAX_BODY_DEPTH + 1), MAX_BODY_DEPTH), true);
  assertEquals(nestsDeeperThan("", MAX_BODY_DEPTH), false);
  assertEquals(nestsDeeperThan("]]]]]][", 0), true, "closers first bank no depth for later");
  assertEquals(nestsDeeperThan('"unterminated [[[', 0), false);
});

Deno.test("nests deeper than: hostile: megabytes of brackets are scanned quickly", () => {
  const deep = "[".repeat(1_900_000) + "]".repeat(1_900_000);
  const started = performance.now();
  assert(nestsDeeperThan(deep, MAX_BODY_DEPTH));
  const flat = "[" + "1,".repeat(1_900_000) + "1]";
  assertEquals(nestsDeeperThan(flat, MAX_BODY_DEPTH), false);
  const took = performance.now() - started;
  assertFasterThan(took, 500, `scanning took ${took} ms`);
});

/**
 * A board connection that never answers: these tests reach no board.
 */
function connect(): Transport {
  const [, client] = inProcessPair();
  return client;
}

/**
 * An endpoint on a gateway whose clock is `clock.now`, counting how often the person is asked
 * about an agent.
 */
function setUp() {
  // A gateway on a board that never answers, with a clock the test moves.
  const clock = { now: 1_000 };
  const gateway = new McpGateway({
    boards: { list: () => [] },
    connect,
    now: () => clock.now,
  });
  // Every agent the person is asked about is noted, and allowed to read.
  const asked: string[] = [];
  const endpoint = serveMcp({
    gateway,
    access: (_token, client) => {
      asked.push(client.name);
      return { scope: { readOnly: true, boards: "all" } };
    },
    port: 0,
  });
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  // A POST of `body` as it is, so a test can send what no client would.
  const post = async (body: string, extra: Record<string, string> = {}) => {
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers: { ...headers, ...extra },
      body,
    });
    return { status: response.status, text: await response.text(), response };
  };
  const initialize = async () => {
    const message = { jsonrpc: "2.0", id: 1, method: "initialize", params: {} };
    const { response } = await post(JSON.stringify(message));
    return response.headers.get("mcp-session-id") ?? "";
  };
  return { clock, gateway, endpoint, asked, post, initialize };
}

Deno.test("endpoint: a session that is not one is refused before its body is read (#795)", async () => {
  const { endpoint, post } = setUp();
  try {
    const deep = "[".repeat(1_900_000) + "]".repeat(1_900_000);
    const started = performance.now();
    const answer = await post(deep, { "mcp-session-id": "not-a-session" });
    const took = performance.now() - started;
    assertEquals(answer.status, 404);
    assertFasterThan(took, 300, `refusing took ${took} ms`);
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: a body nesting past the limit is refused by name, before parsing (#795)", async () => {
  const { endpoint, post, initialize } = setUp();
  try {
    const session = await initialize();
    const at = (depth: number) => "[".repeat(depth) + "]".repeat(depth);
    const message = (input: string) =>
      `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"board_list","arguments":{"x":${input}}}}`;
    const over = await post(message(at(MAX_BODY_DEPTH)), { "mcp-session-id": session });
    assertStringIncludes(over.text, `nests deeper than ${MAX_BODY_DEPTH} levels`);
    // Four levels of message around it leave room for this much of the agent's own.
    const fits = await post(message(at(MAX_BODY_DEPTH - 4)), { "mcp-session-id": session });
    assert(!fits.text.includes("nests deeper"), fits.text);
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: the person is asked only about an initialize (#796)", async () => {
  const { endpoint, asked, post } = setUp();
  try {
    await expectPrototypeUntouched(async () => {
      for (const method of ["tools/list", "tools/call", "resources/read", ...PROTOTYPE_WORDS]) {
        const body = JSON.stringify({ jsonrpc: "2.0", id: 7, method, params: {} });
        const answer = await post(body);
        assertStringIncludes(answer.text, "initialize first", method);
        assertStringIncludes(answer.text, '"id":7', "the refusal answers the request's id");
      }
      // A notification and a response without a session are refused alike.
      assertStringIncludes(
        (await post('{"jsonrpc":"2.0","method":"initialize"}')).text,
        "initialize first",
      );
    });
    assertEquals(asked, []);
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: boundary: a full gateway refuses before the person is asked (#796)", async () => {
  const { gateway, endpoint, asked, initialize } = setUp();
  try {
    const start = { id: 0, method: "initialize", params: {} };
    for (let index = 0; index < MAX_AGENT_SESSIONS; index++) {
      gateway.initialize({ scope: { readOnly: true, boards: "all" } }, start);
    }
    assertEquals(await initialize(), "");
    assertEquals(asked, []);
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: a session swept as idle loses its token and its event stream (#798)", async () => {
  const { clock, gateway, endpoint, post, initialize } = setUp();
  try {
    const session = await initialize();
    const stream = await fetch(endpoint.url, {
      headers: { accept: "text/event-stream", "mcp-session-id": session },
    });
    assertEquals(stream.status, 200);
    // An open stream keeps the session past SESSION_END_MS (ADR-0665); once it is gone and the
    // agent has been away that long, the session is swept and takes its token with it.
    clock.now += SESSION_END_MS + 1;
    gateway.sweep();
    assertEquals(gateway.size, 1);
    await stream.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 50));
    clock.now += SESSION_END_MS + 1;
    gateway.sweep();
    const body = JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} });
    const gone = await post(body, { "mcp-session-id": session });
    assertEquals(gone.status, 404);
    assert(gone.text.includes("connect again by sending initialize"), gone.text);
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: realistic: an ended session's DELETE and a second close change nothing", async () => {
  const { endpoint, initialize } = setUp();
  const session = await initialize();
  const ended = await fetch(endpoint.url, {
    method: "DELETE",
    headers: { "mcp-session-id": session },
  });
  assertEquals([ended.status, await ended.text()], [200, "session ended"]);
  const again = await fetch(endpoint.url, {
    method: "DELETE",
    headers: { "mcp-session-id": session },
  });
  assertEquals(again.status, 404);
  await again.body?.cancel();
  await endpoint.close();
  await endpoint.close();
});
