/**
 * What the MCP endpoint says to a client that is turned away (#3930, #3931, ADR-0672): a request
 * that is not an `initialize` and names no session is answered 400, as the Streamable HTTP
 * transport sets out, and a 401 carries a `WWW-Authenticate` challenge in the Bearer scheme that
 * names no OAuth metadata, so a client holding a key is never sent looking for a sign in page.
 * Boundary: each refusal code the app gives, and a request that names a session as before.
 * Hostile: prototype words as methods, a challenge built from a refusal text with quotes and line
 * breaks, and the OAuth discovery paths a client probes after a 401.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { type Access, type AccessRefused, McpGateway, serveMcp } from "../module.ts";
import { CHALLENGE, challengeFor, NOT_THE_ENDPOINT } from "../src/http.ts";

/**
 * A board connection that never answers: these tests reach no board.
 */
function connect(): Transport {
  const [, client] = inProcessPair();
  return client;
}

/**
 * An endpoint whose access check answers `answer`, and a way to send it what no client would.
 */
function setUp(
  answer: Access | AccessRefused | null = { scope: { readOnly: true, boards: "all" } },
) {
  const gateway = new McpGateway({ boards: { list: () => [] }, connect });
  const endpoint = serveMcp({ gateway, access: () => answer, port: 0 });
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const send = async (method: string, body: string | null, extra: Record<string, string> = {}) => {
    const response = await fetch(endpoint.url, {
      method,
      headers: { ...headers, ...extra },
      ...(body === null ? {} : { body }),
    });
    return { status: response.status, text: await response.text(), response };
  };
  const rpc = (method: string, id: number | null = 1) =>
    JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params: {} });
  return { endpoint, send, rpc };
}

Deno.test("endpoint: a request without a session that is no initialize is answered 400 (#3930)", async () => {
  const { endpoint, send, rpc } = setUp();
  try {
    await expectPrototypeUntouched(async () => {
      for (
        const method of ["tools/list", "ping", "notifications/initialized", ...PROTOTYPE_WORDS]
      ) {
        const answer = await send("POST", rpc(method, 7));
        assertEquals(answer.status, 400, method);
        assertStringIncludes(answer.text, "initialize first", method);
        assertStringIncludes(answer.text, '"id":7', "the refusal answers the request's id");
      }
    });
    // A notification, a response, a batch, broken JSON and an empty body have no session either.
    const notification = await send("POST", rpc("notifications/initialized", null));
    assertEquals(notification.status, 400);
    assertEquals((await send("POST", '{"jsonrpc":"2.0","id":3,"result":{}}')).status, 400);
    assertEquals((await send("POST", `[${rpc("initialize")}]`)).status, 400);
    assertEquals((await send("POST", "{")).status, 400);
    assertEquals((await send("POST", "")).status, 400);
    assertEquals((await send("POST", "[".repeat(100) + "]".repeat(100))).status, 400);
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: an initialize without a session still starts one, and the session works", async () => {
  const { endpoint, send, rpc } = setUp();
  try {
    const started = await send("POST", rpc("initialize"));
    assertEquals(started.status, 200);
    const session = started.response.headers.get("mcp-session-id") ?? "";
    assert(session !== "");
    const pinged = await send("POST", rpc("ping", 2), { "mcp-session-id": session });
    assertEquals(pinged.status, 200);
    const told = await send("POST", rpc("notifications/initialized", null), {
      "mcp-session-id": session,
    });
    assertEquals(told.status, 202);
    // The same request with the header taken away is refused, so the header is what decides.
    assertEquals((await send("POST", rpc("ping", 3))).status, 400);
    assertEquals((await send("GET", null, { accept: "text/event-stream" })).status, 400);
    assertEquals((await send("DELETE", null)).status, 400);
    assertEquals((await send("POST", rpc("ping", 4), { "mcp-session-id": "gone" })).status, 404);
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: a 401 carries a Bearer challenge that names no OAuth metadata (#3931)", async () => {
  // Each way a key is refused, with the challenge it must get: only a bad key says invalid_token.
  const refusals: [string, Access | AccessRefused | null, string][] = [
    ["a check that refuses without saying why", null, CHALLENGE],
    ["no key", { refused: "missing_key", message: "send a key" }, CHALLENGE],
    [
      "a malformed key",
      { refused: "malformed_key", message: "no" },
      `${CHALLENGE}, error="invalid_token"`,
    ],
    [
      "an unknown key",
      { refused: "unknown_key", message: "no" },
      `${CHALLENGE}, error="invalid_token"`,
    ],
    [
      "a revoked key",
      { refused: "revoked_key", message: "no" },
      `${CHALLENGE}, error="invalid_token"`,
    ],
    ["a vault that is not here", { refused: "vault_unavailable", message: "no" }, CHALLENGE],
    ["a refusal code nobody knows", { refused: "other", message: "no" }, CHALLENGE],
  ];
  for (const [what, answer, challenge] of refusals) {
    const { endpoint, send, rpc } = setUp(answer);
    try {
      const refused = await send("POST", rpc("initialize"));
      assertEquals(refused.status, 401, what);
      assertEquals(refused.response.headers.get("www-authenticate"), challenge, what);
      assert(!challenge.includes("resource_metadata"), what);
      assertEquals(refused.response.headers.get("access-control-allow-origin"), null, what);
    } finally {
      await endpoint.close();
    }
  }
});

Deno.test("challenge for: only a key the check calls bad is an invalid token", () => {
  assertEquals(challengeFor(null), 'Bearer realm="Notorious"');
  assertEquals(challengeFor("missing_key"), CHALLENGE);
  for (const bad of ["malformed_key", "unknown_key", "revoked_key"]) {
    assertEquals(challengeFor(bad), `${CHALLENGE}, error="invalid_token"`, bad);
  }
});

Deno.test("challenge for: hostile: a refusal text with quotes and line breaks never reaches the header", async () => {
  const hostile =
    'x", error="insufficient_scope", resource_metadata="http://evil.example/\r\nSet-Cookie: a=b';
  assertEquals(challengeFor(hostile), CHALLENGE);
  const { endpoint, send, rpc } = setUp({ refused: hostile, message: hostile });
  try {
    const refused = await send("POST", rpc("initialize"));
    assertEquals(refused.status, 401);
    assertEquals(refused.response.headers.get("www-authenticate"), CHALLENGE);
    assertEquals(refused.response.headers.get("set-cookie"), null);
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: the OAuth discovery paths a client probes after a 401 are 404, not another 401", async () => {
  const { endpoint } = setUp(null);
  try {
    const origin = new URL(endpoint.url).origin;
    // Every place a client looks for a sign in; none may look like one.
    const paths = [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-authorization-server",
      "/.well-known/openid-configuration",
      "/register",
      "/authorize",
      "/token",
    ];
    for (const path of paths) {
      for (const method of ["GET", "POST"]) {
        const response = await fetch(`${origin}${path}`, {
          method,
          body: method === "POST" ? "{}" : null,
        });
        await response.body?.cancel();
        assertEquals(response.status, 404, `${method} ${path}`);
        assertEquals(response.headers.get("www-authenticate"), null, `${method} ${path}`);
      }
    }
  } finally {
    await endpoint.close();
  }
});

Deno.test("endpoint: a path that is not the endpoint says to send a key, in words a client prints (#3931)", async () => {
  const { endpoint } = setUp(null);
  try {
    const origin = new URL(endpoint.url).origin;
    const response = await fetch(`${origin}/register`, { method: "POST", body: "{}" });
    const text = await response.text();
    assertEquals(response.status, 404);
    assertEquals(text, NOT_THE_ENDPOINT);
    assertStringIncludes(text, "Authorization: Bearer");
    assertStringIncludes(text, "/mcp");
  } finally {
    await endpoint.close();
  }
});
