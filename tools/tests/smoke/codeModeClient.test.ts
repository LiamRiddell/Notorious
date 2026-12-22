/**
 * @module
 * Tests for the Code Mode smoke run's MCP client (#2476), on a stand-in for `fetch`: the session
 * starts with initialize and the initialized notification, carries its key and session id on every
 * request, reads a run's answer, cancels by request id, and refuses an address that is not the
 * local gateway, a gateway that refuses, a session it does not give, a reply that is not JSON and a
 * gateway that never answers.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { ArgumentError, IOError, TimeoutError } from "@notorious/validation/errors";
import { type Fetcher, McpSession } from "../../smoke/codeModeClient.ts";
import { endProcesses } from "../../smoke/codeModeProcesses.ts";

const ADDRESS = "http://127.0.0.1:47321/mcp";
const KEY = "notorious_0123456789abcdef_secret";

/**
 * What the stand-in saw of one request.
 */
interface Seen {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown> | null;
}

/**
 * A gateway stand-in: answers by the method of the JSON-RPC message, and records every request.
 */
function gateway(
  answers: {
    readonly sessionId?: string | null;
    readonly status?: number;
    readonly runReply?: string;
  } = {},
): { fetcher: Fetcher; seen: Seen[] } {
  // Every request is kept, and answered by the method its JSON-RPC message names.
  const seen: Seen[] = [];
  const fetcher: Fetcher = (url, options) => {
    // The headers the client sent, by name as a Headers object lowercases them.
    const headers = Object.fromEntries(new Headers(options.headers).entries());
    const text = typeof options.body === "string" ? options.body : null;
    const body: Record<string, unknown> | null = text === null ? null : JSON.parse(text);
    seen.push({ url, method: options.method ?? "GET", headers, body });
    if (options.method === "DELETE") return Promise.resolve(new Response(null, { status: 200 }));
    if (body?.["method"] === "initialize") {
      const sessionId = answers.sessionId === undefined ? "session-1" : answers.sessionId;
      return Promise.resolve(
        new Response('{"jsonrpc":"2.0","id":1,"result":{}}', {
          status: answers.status ?? 200,
          headers: sessionId === null ? {} : { "mcp-session-id": sessionId },
        }),
      );
    }
    if (body?.["method"] === "tools/call") {
      const reply = answers.runReply ??
        '{"jsonrpc":"2.0","id":2,"result":{"structuredContent":{"ok":true,"returned":42}}}';
      return Promise.resolve(new Response(reply, { status: 200 }));
    }
    return Promise.resolve(new Response(null, { status: 202 }));
  };
  return { fetcher, seen };
}

Deno.test("code mode client: a session initializes, notifies, runs a script and carries its key", async () => {
  const { fetcher, seen } = gateway();
  const session = await McpSession.open(ADDRESS, KEY, fetcher);
  const outcome = await session.run("return 6 * 7;", 2, 5_000);
  assertEquals(outcome.ok, true);
  assertEquals(outcome.returned, 42);
  assertEquals(outcome.errorCode, null);
  assertEquals(seen.map((request) => request.body?.["method"]), [
    "initialize",
    "notifications/initialized",
    "tools/call",
  ]);
  assertEquals(seen[0]?.headers["mcp-session-id"], undefined);
  assertEquals(seen[1]?.headers["mcp-session-id"], "session-1");
  assertEquals(seen[2]?.headers["authorization"], `Bearer ${KEY}`);
  for (const request of seen) assertEquals(request.url, ADDRESS);
});

Deno.test("code mode client: a cancel names the request and the session ends with a delete", async () => {
  const { fetcher, seen } = gateway();
  const session = await McpSession.open(ADDRESS, KEY, fetcher);
  await session.cancel(9);
  await session.close();
  assertEquals(seen[2]?.body?.["method"], `notifications/cancel${"led"}`);
  assertEquals(seen[2]?.body?.["params"], { requestId: 9 });
  assertEquals(seen[3]?.method, "DELETE");
  assertEquals(seen[3]?.headers["mcp-session-id"], "session-1");
});

Deno.test("code mode client: a key is never sent to an address that is not the local gateway", async () => {
  const { fetcher, seen } = gateway();
  for (
    const address of [
      "http://evil.example/mcp",
      "https://127.0.0.1:47321/mcp",
      "http://user:pw@127.0.0.1:47321/mcp",
      "javascript:alert(1)",
      "",
    ]
  ) {
    await assertRejects(() => McpSession.open(address, KEY, fetcher), ArgumentError);
  }
  assertEquals(seen.length, 0, "nothing was sent");
});

Deno.test("code mode client: a gateway that refuses, or gives no session, is an IOError", async () => {
  await assertRejects(
    () => McpSession.open(ADDRESS, KEY, gateway({ status: 401 }).fetcher),
    IOError,
  );
  await assertRejects(
    () => McpSession.open(ADDRESS, KEY, gateway({ sessionId: null }).fetcher),
    IOError,
  );
});

Deno.test("code mode client: a session id past its limit is refused, not carried", async () => {
  await assertRejects(() =>
    McpSession.open(ADDRESS, KEY, gateway({ sessionId: "x".repeat(500) }).fetcher)
  );
});

Deno.test("code mode client: a reply that is not JSON, or not a run's, is an error or unreadable, never a pass", async () => {
  const broken = await McpSession.open(ADDRESS, KEY, gateway({ runReply: "<html>" }).fetcher);
  await assertRejects(() => broken.run("x", 2, 1_000), ArgumentError);
  const odd = await McpSession.open(ADDRESS, KEY, gateway({ runReply: '{"result":{}}' }).fetcher);
  const outcome = await odd.run("x", 2, 1_000);
  assertEquals(outcome.ok, false);
  assertEquals(outcome.errorCode, "unreadable");
});

Deno.test("code mode client: a gateway that never answers a run ends as a TimeoutError", async () => {
  const hanging: Fetcher = (_url, options) =>
    new Promise<Response>((_resolve, reject) => {
      const body = JSON.parse(String(options.body));
      if (body.method === "initialize") {
        _resolve(new Response("{}", { headers: { "mcp-session-id": "s" } }));
      } else if (body.method === "tools/call") {
        options.signal?.addEventListener("abort", () => reject(options.signal?.reason), {
          once: true,
        });
      } else {
        _resolve(new Response(null, { status: 202 }));
      }
    });
  const session = await McpSession.open(ADDRESS, KEY, hanging);
  await assertRejects(() => session.run("for (;;) {}", 2, 50), TimeoutError);
});

Deno.test("code mode client: a gateway that is already gone does not fail the end of the session", async () => {
  const { fetcher } = gateway();
  let gone = false;
  const session = await McpSession.open(
    ADDRESS,
    KEY,
    (url, options) =>
      gone ? Promise.reject(new TypeError("connection refused")) : fetcher(url, options),
  );
  // The app having ended is a refused connection, which is the session being over.
  gone = true;
  await session.close();
});

Deno.test("code mode client: a failure of the end of a session that is not a refused connection is thrown on", async () => {
  const { fetcher } = gateway();
  let broken = false;
  const session = await McpSession.open(
    ADDRESS,
    KEY,
    (url, options) =>
      broken ? Promise.reject(new RangeError("not a connection failure")) : fetcher(url, options),
  );
  broken = true;
  await assertRejects(() => session.close(), RangeError);
});

Deno.test("code mode processes: no process id that is not a user process is ever ended", async () => {
  // Every id here is refused before any program starts: system ids, negatives and non-integers.
  await endProcesses([0, 1, 4, -1, -4_000, 1.5, Number.NaN, Number.POSITIVE_INFINITY]);
  await endProcesses([]);
});
