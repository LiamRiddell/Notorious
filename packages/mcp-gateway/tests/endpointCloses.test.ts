/**
 * @module
 * Closing the MCP endpoint never waits on the person or on a client (#844). An agent whose
 * `initialize` waits to be let in is answered 503 as the endpoint closes, and an answer that
 * comes after starts no session; a body that does not arrive within the body deadline is
 * answered 408; and the requests still under way are given the close deadline before their
 * connections are dropped, so a client streaming a body forever, one whose headers never end,
 * or a tool call waiting on the person cannot hold Quit. The parts are tested on their own:
 * `untilAborted`, `settledWithin`, `readBytes` and `parseBody`.
 */
import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import {
  type Access,
  BODY_DEADLINE_MS,
  CLOSE_DEADLINE_MS,
  MAX_BODY_BYTES,
  MAX_BODY_DEPTH,
  type McpEndpoint,
  McpGateway,
  serveMcp,
} from "../module.ts";
import { parseBody, readBytes, settledWithin, untilAborted } from "../src/http.ts";

const ALLOWED: Access = { name: "Scout", scope: { readOnly: true, boards: "all" } };

/**
 * A board connection that never answers: these tests reach no board.
 */
function connect(): Transport {
  const [, client] = inProcessPair();
  return client;
}

/**
 * Milliseconds since `started`.
 */
const since = (started: number) => performance.now() - started;

/**
 * Lets held promises run up to where they wait.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The body of an `initialize` from a client named `name`.
 */
function initialize(name = "Scout"): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", clientInfo: { name } },
  });
}

/**
 * Posts `body` to the endpoint, answering the status and the session it started, or the error
 * when the connection was dropped.
 */
async function post(
  endpoint: McpEndpoint,
  body: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; session: string | null } | string> {
  try {
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    });
    await response.body?.cancel();
    return { status: response.status, session: response.headers.get("mcp-session-id") };
  } catch (error) {
    return String(error);
  }
}

/**
 * The status a post answered, failing the test when the connection was dropped instead.
 */
function statusOf(reply: { status: number } | string): number {
  if (typeof reply === "string") throw new Error(`no answer: ${reply}`);
  return reply.status;
}

/**
 * An endpoint whose access check waits until the test answers it, and the answers to give.
 */
function waitingEndpoint(options: { bodyDeadlineMs?: number; closeDeadlineMs?: number } = {}) {
  const gateway = new McpGateway({ boards: { list: () => [] }, connect });
  const answers: ((access: Access | null) => void)[] = [];
  const asked: string[] = [];
  const endpoint = serveMcp({
    gateway,
    access: (_token, client) => {
      asked.push(client.name);
      return new Promise((resolve) => answers.push(resolve));
    },
    port: 0,
    ...options,
  });
  return { gateway, endpoint, answers, asked };
}

/**
 * Waits until the access check has been asked `count` times.
 */
async function askedTimes(asked: readonly string[], count: number): Promise<void> {
  for (let tries = 0; tries < 300 && asked.length < count; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assertEquals(asked.length, count, "the person was asked");
}

Deno.test("untilAborted: answers the value, or null once the signal aborts first", async () => {
  const stop = new AbortController();
  assertEquals(await untilAborted(Promise.resolve(7), stop.signal), { value: 7 });
  assertEquals(await untilAborted("plain", stop.signal), { value: "plain" });
  assertEquals(await untilAborted(null, stop.signal), { value: null }, "null is a value");
  const never = new Promise<number>(() => {});
  const waiting = untilAborted(never, stop.signal);
  stop.abort();
  assertEquals(await waiting, null);
});

Deno.test("untilAborted: boundary: a signal aborted already, and one aborted after the value", async () => {
  const stop = new AbortController();
  stop.abort();
  assertEquals(await untilAborted(Promise.resolve(1), stop.signal), null);
  const later = new AbortController();
  const answered = await untilAborted(Promise.resolve(2), later.signal);
  later.abort();
  assertEquals(answered, { value: 2 }, "aborting afterwards changes nothing");
});

Deno.test("untilAborted: hostile: a failure passes through, and nothing is left listening", async () => {
  const stop = new AbortController();
  await assertRejects(() => untilAborted(Promise.reject(new Error("broken")), stop.signal), Error);
  // Thousands of waits on one signal leave no listener behind to run when it aborts.
  const counted = { added: 0, removed: 0 };
  const add = stop.signal.addEventListener.bind(stop.signal);
  const remove = stop.signal.removeEventListener.bind(stop.signal);
  stop.signal.addEventListener = (...args: Parameters<AbortSignal["addEventListener"]>) => {
    counted.added++;
    add(...args);
  };
  stop.signal.removeEventListener = (...args: Parameters<AbortSignal["removeEventListener"]>) => {
    counted.removed++;
    remove(...args);
  };
  for (let at = 0; at < 5_000; at++) {
    assertEquals(await untilAborted(at, stop.signal), { value: at });
  }
  assertEquals(counted, { added: 5_000, removed: 5_000 });
});

Deno.test("settledWithin: waits for every promise, settled or failed, but no longer than asked", async () => {
  let started = performance.now();
  await settledWithin([Promise.resolve(1), Promise.reject(new Error("failed"))], 5_000);
  assert(since(started) < 1_000, "settled work is not waited past");
  started = performance.now();
  await settledWithin([], 5_000);
  assert(since(started) < 1_000, "nothing to wait for");
  started = performance.now();
  await settledWithin([new Promise(() => {})], 50);
  assert(since(started) >= 45, "work that never settles is waited for the deadline");
  started = performance.now();
  await settledWithin([new Promise(() => {})], 0);
  assert(since(started) < 1_000, "a zero deadline waits for nothing");
});

/**
 * A request whose body arrives as `chunks`, then stays open when `endless` is set.
 */
function streamed(chunks: Uint8Array[], endless = false): Request {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (!endless) controller.close();
    },
  });
  return new Request("http://127.0.0.1/mcp", { method: "POST", body });
}

Deno.test("readBytes: reads a whole body, an empty one, and none at all", async () => {
  const open = new AbortController().signal;
  const bytes = await readBytes(streamed([new Uint8Array([1, 2]), new Uint8Array([3])]), open);
  assertEquals(bytes, new Uint8Array([1, 2, 3]));
  assertEquals(await readBytes(streamed([]), open), new Uint8Array(0));
  const bare = new Request("http://127.0.0.1/mcp", { method: "POST" });
  assertEquals(await readBytes(bare, open), new Uint8Array(0));
});

Deno.test("readBytes: boundary: exactly the limit is read, one byte more is refused", async () => {
  const open = new AbortController().signal;
  const full = await readBytes(streamed([new Uint8Array(MAX_BODY_BYTES)]), open);
  assertInstanceOf(full, Uint8Array);
  assertEquals(full.byteLength, MAX_BODY_BYTES);
  const over = await readBytes(streamed([new Uint8Array(MAX_BODY_BYTES), new Uint8Array(1)]), open);
  assertInstanceOf(over, Response);
  assertEquals(over.status, 413);
  await over.body?.cancel();
  const said = new Request("http://127.0.0.1/mcp", {
    method: "POST",
    headers: { "content-length": String(MAX_BODY_BYTES + 1) },
  });
  const refused = await readBytes(said, open);
  assertInstanceOf(refused, Response);
  assertEquals(refused.status, 413);
  await refused.body?.cancel();
});

Deno.test("readBytes: hostile: a body that never ends is cut off when the signal aborts", async () => {
  const stop = new AbortController();
  const reading = readBytes(streamed([new Uint8Array(10)], true), stop.signal);
  await settle();
  stop.abort();
  const answer = await reading;
  assertInstanceOf(answer, Response);
  assertEquals(answer.status, 408);
  await answer.body?.cancel();
  const already = await readBytes(streamed([], true), stop.signal);
  assertInstanceOf(already, Response);
  assertEquals(already.status, 408, "a signal aborted before the read refuses at once");
  await already.body?.cancel();
});

Deno.test("parseBody: reads JSON, and refuses text that is not UTF-8, not JSON, or too deep", async () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  assertEquals(parseBody(encode('{"a":[1]}')), { value: { a: [1] } });
  for (
    const bytes of [
      new Uint8Array([0xff, 0xfe]),
      encode("{not json"),
      encode(""),
      encode("[".repeat(MAX_BODY_DEPTH + 1) + "]".repeat(MAX_BODY_DEPTH + 1)),
    ]
  ) {
    const refused = parseBody(bytes);
    assertInstanceOf(refused, Response);
    assertEquals(refused.status, 200, "a JSON-RPC error, answered as one");
    assert((await refused.text()).includes('"error"'));
  }
});

Deno.test("parseBody: hostile: prototype words as keys are read as data", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const parsed = parseBody(
        new TextEncoder().encode(JSON.stringify({ [word]: { polluted: 1 } })),
      );
      assert(!(parsed instanceof Response), word);
    }
    return Promise.resolve();
  });
});

Deno.test("endpoint: the defaults give a body half a minute and the close two seconds", () => {
  assertEquals(BODY_DEADLINE_MS, 30_000);
  assertEquals(CLOSE_DEADLINE_MS, 2_000);
});

Deno.test("endpoint: an agent waiting to be let in is answered 503 as the endpoint closes", async () => {
  const { gateway, endpoint, answers, asked } = waitingEndpoint();
  const waiting = post(endpoint, initialize());
  await askedTimes(asked, 1);
  const started = performance.now();
  await endpoint.close();
  assert(since(started) < 1_500, `closing took ${since(started)} ms`);
  assertEquals(statusOf(await waiting), 503);
  // The person's answer, coming after the close, starts no session.
  answers[0]?.(ALLOWED);
  await settle();
  assertEquals(gateway.size, 0);
});

Deno.test("endpoint: an answer that comes as the endpoint closes starts no session", async () => {
  const { gateway, endpoint, answers, asked } = waitingEndpoint();
  const waiting = post(endpoint, initialize());
  await askedTimes(asked, 1);
  answers[0]?.(ALLOWED);
  const closing = endpoint.close();
  const reply = await waiting;
  await closing;
  // Either the agent was let in before the close, and its session was ended, or it was not.
  assert(typeof reply === "string" || [200, 503].includes(reply.status), JSON.stringify(reply));
  assertEquals(gateway.size, 0);
});

/**
 * Opens a raw connection and starts a POST whose chunked body runs on, or whose headers never
 * end, writing until stopped or until the server drops the connection.
 */
async function runaway(port: number, kind: "body" | "headers" | "slow body") {
  const connection = await Deno.connect({ hostname: "127.0.0.1", port });
  const encoder = new TextEncoder();
  const head = kind === "headers"
    ? `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`
    : `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\n` +
      "Transfer-Encoding: chunked\r\n\r\n";
  await connection.write(encoder.encode(head));
  let open = true;
  const piece = kind === "body"
    ? encoder.encode(`4000\r\n${" ".repeat(0x4000)}\r\n`)
    : encoder.encode(kind === "slow body" ? "1\r\n \r\n" : "X-Slow: 1\r\n");
  // Writes on in the background; a write the server refuses ends it.
  const writing = (async () => {
    while (open) {
      try {
        await connection.write(piece);
      } catch {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, kind === "body" ? 1 : 50));
    }
  })();
  return {
    connection,
    stop: async () => {
      open = false;
      await writing;
      try {
        connection.close();
      } catch {
        // The server closed it already.
      }
    },
  };
}

/**
 * The first line the server wrote to a raw connection, or "" when it wrote none.
 */
async function statusLine(connection: Deno.Conn): Promise<string> {
  const buffer = new Uint8Array(512);
  const read = await connection.read(buffer).catch(() => null);
  if (read === null) return "";
  return new TextDecoder().decode(buffer.subarray(0, read)).split("\r\n")[0] ?? "";
}

Deno.test("endpoint: a body that trickles in past its deadline is answered 408", async () => {
  const { endpoint } = waitingEndpoint({ bodyDeadlineMs: 200 });
  const client = await runaway(endpoint.port, "slow body");
  const started = performance.now();
  const line = await statusLine(client.connection);
  assert(line.includes("408"), line);
  assert(since(started) < 2_000, `answered after ${since(started)} ms`);
  await client.stop();
  await endpoint.close();
});

for (const kind of ["body", "headers", "slow body"] as const) {
  Deno.test(`endpoint: closing does not wait on a client whose ${kind} never ends`, async () => {
    const { endpoint } = waitingEndpoint({ closeDeadlineMs: 200 });
    const client = await runaway(endpoint.port, kind);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const started = performance.now();
    await endpoint.close();
    assert(since(started) < 2_000, `closing took ${since(started)} ms`);
    await client.stop();
  });
}

Deno.test("endpoint: closing does not wait past its deadline on a tool call held for the person", async () => {
  // A gateway whose access_request is never answered, as when the person is away.
  const gateway = new McpGateway({
    boards: { list: () => [] },
    connect,
    requestAccess: () => new Promise(() => {}),
  });
  const endpoint = serveMcp({ gateway, access: () => ALLOWED, port: 0, closeDeadlineMs: 200 });
  const started = await post(endpoint, initialize());
  assert(typeof started !== "string" && started.session !== null);
  const call = JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "access_request", arguments: { reason: "more" } },
  });
  const held = post(endpoint, call, { "mcp-session-id": started.session });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const closing = performance.now();
  await endpoint.close();
  assert(since(closing) < 2_000, `closing took ${since(closing)} ms`);
  const reply = await held;
  assert(typeof reply === "string" || reply.status >= 500, JSON.stringify(reply));
  assertEquals(gateway.size, 0);
});

Deno.test("endpoint: closing twice, at once and after, closes once", async () => {
  const { endpoint, asked } = waitingEndpoint();
  const waiting = post(endpoint, initialize());
  await askedTimes(asked, 1);
  await Promise.all([endpoint.close(), endpoint.close()]);
  await endpoint.close();
  assertEquals(statusOf(await waiting), 503);
});

Deno.test("endpoint: closing with no request under way is quick", async () => {
  const { endpoint } = waitingEndpoint();
  const started = performance.now();
  await endpoint.close();
  assert(since(started) < 1_000, `closing took ${since(started)} ms`);
});

Deno.test("endpoint: hostile: agents named like prototype members, all waiting, are all answered 503", async () => {
  await expectPrototypeUntouched(async () => {
    const { gateway, endpoint, asked } = waitingEndpoint();
    const names = PROTOTYPE_WORDS.slice(0, 8);
    const waiting = names.map((name) => post(endpoint, initialize(name)));
    await askedTimes(asked, names.length);
    await endpoint.close();
    const statuses = await Promise.all(waiting.map(async (reply) => statusOf(await reply)));
    assertEquals(statuses, names.map(() => 503));
    assertEquals(gateway.size, 0);
  });
});

Deno.test("endpoint: a signal that stops the server ends the access checks waiting too", async () => {
  const stop = new AbortController();
  const gateway = new McpGateway({ boards: { list: () => [] }, connect });
  const asked: string[] = [];
  const endpoint = serveMcp({
    gateway,
    access: (_token, client) => {
      asked.push(client.name);
      return new Promise(() => {});
    },
    port: 0,
    signal: stop.signal,
  });
  const waiting = post(endpoint, initialize());
  await askedTimes(asked, 1);
  stop.abort();
  const reply = await waiting;
  assert(typeof reply === "string" || reply.status === 503, JSON.stringify(reply));
  const started = performance.now();
  await endpoint.close();
  assert(since(started) < 1_000, `closing after the signal took ${since(started)} ms`);
});
