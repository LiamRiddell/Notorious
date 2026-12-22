/**
 * @module
 * Keys (ADR-0530 decision 3): the key reaches the SDK only as the request's authorization header,
 * inside the worker. Every place a key could be written, a log line, an error's message, context,
 * wire form and stack, a turn event and a recorded request body, is scanned for it after runs that
 * go right and runs that go wrong. The AI SDK's telemetry is not in play at all: the adapter does
 * not import the `ai` package, which is where telemetry lives, and the only network traffic is
 * the one fenced address.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { isNotoriousError, toWire } from "@notorious/validation/errors";
import { fixtureAnswer, startFixtureServer } from "./fixtureServer.ts";
import { collect, MOVE_TOOL_REQUEST, providerFor, sseOf } from "./support.ts";
import { runTurn, type TurnEvent } from "../src/turnRunner.ts";

const KEY = "sk-live-SECRET-0123456789abcdef";

/**
 * Records everything the console gets while `run` goes, and gives it back.
 */
async function consoleOf(run: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  // The console is reached by name from the global object, so the test can swap its methods.
  const target: Console = Reflect.get(globalThis, "console");
  const original = { ...target };
  for (const name of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    target[name] = (...parts: unknown[]) => void lines.push(parts.map(String).join(" "));
  }
  try {
    await run();
  } finally {
    Object.assign(target, original);
  }
  return lines.join("\n");
}

/**
 * The header names a request to a model server has.
 */
const ALLOWED_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "content-type",
  "content-length",
  "accept",
  "accept-encoding",
  "accept-language",
  "user-agent",
  "host",
  "connection",
]);

Deno.test("a successful turn writes the key nowhere but the one header", async () => {
  // The turn runs against a keyed server with the console recorded; each place a key could land is then read.
  const server = startFixtureServer(() => fixtureAnswer("openaiToolCall.sse"));
  try {
    const { provider } = providerFor(server.address, "openai-compatible", KEY);
    const events: TurnEvent[] = [];
    const logged = await consoleOf(async () => {
      for await (
        const event of runTurn({
          model: provider,
          messages: MOVE_TOOL_REQUEST.messages,
          tools: MOVE_TOOL_REQUEST.tools,
          executeTool: () => Promise.resolve({ ok: true, text: "moved" }),
          signal: new AbortController().signal,
          maxSteps: 2,
        })
      ) events.push(event);
    });
    assertFalse(logged.includes(KEY), "console");
    // The SDK reports nothing: no telemetry integration is registered, in the turn or after it (ADR-0532).
    assertEquals(Reflect.get(globalThis, "AI_SDK_TELEMETRY_INTEGRATIONS"), undefined, "telemetry");
    assertFalse(JSON.stringify(events).includes(KEY), "turn events");
    for (const request of server.requests) {
      assertFalse(request.body.includes(KEY), "request body");
      assertEquals(request.headers["authorization"], `Bearer ${KEY}`);
      const elsewhere = Object.entries(request.headers).filter(([name, value]) =>
        name !== "authorization" && value.includes(KEY)
      );
      assertEquals(elsewhere, [], "no other header");
      assertFalse(request.path.includes(KEY), "path");
      // The host name the SDK reads when it loads (ADR-0532) is sent nowhere. The headers are the few
      // a request has and no other name, so there is no header that could carry it, and the text of
      // the request does not hold the name when it is long enough to be told from other words.
      for (const name of Object.keys(request.headers)) {
        assert(ALLOWED_HEADERS.has(name.toLowerCase()), `an unexpected header: ${name}`);
      }
      const host = Deno.hostname().toLowerCase();
      const sent = [request.path, request.body, ...Object.values(request.headers)].join(" ");
      if (host.length >= 6) assertFalse(sent.toLowerCase().includes(host), "the host name is sent");
    }
  } finally {
    await server.close();
  }
});

const FAILURES = [
  {
    name: "a rejected key that the server echoes",
    answer: { status: 401, contentType: "application/json", body: `{"error":"bad key ${KEY}"}` },
  },
  { name: "a page that quotes it", answer: { contentType: "text/html", body: `<p>${KEY}</p>` } },
  {
    name: "a stream that quotes it then breaks",
    answer: { contentType: "text/event-stream", body: `data: {"x":"${KEY}"\n\n` },
  },
  {
    name: "a stream that carries it as an error part",
    answer: { contentType: "text/event-stream", body: sseOf([{ error: { message: KEY } }]) },
  },
];

for (const failure of FAILURES) {
  Deno.test(`${failure.name}: no error, its wire form, its causes or the console holds the key`, async () => {
    const server = startFixtureServer(() => failure.answer);
    try {
      const { provider } = providerFor(server.address, "openai-compatible", KEY);
      let result: Awaited<ReturnType<typeof collect>> | undefined;
      const logged = await consoleOf(async () => {
        result = await collect(provider, MOVE_TOOL_REQUEST);
      });
      assertFalse(logged.includes(KEY), "console");
      const error = result?.error;
      assert(error instanceof Error, "the failure is a typed error");
      const parts = [
        error.message,
        error.stack ?? "",
        JSON.stringify(isNotoriousError(error) ? toWire(error) : {}),
        String(error.cause),
      ];
      for (const part of parts) assertFalse(part.includes(KEY), part.slice(0, 80));
      assertFalse(JSON.stringify(result?.events).includes(KEY));
    } finally {
      await server.close();
    }
  });
}

Deno.test("a placeholder key sends no header at all, so there is nothing to leak", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  try {
    const { effectiveKey } = await import("../src/providerKinds.ts");
    await collect(
      providerFor(server.address, "openai-compatible", effectiveKey("ollama")).provider,
      MOVE_TOOL_REQUEST,
    );
    assertFalse("authorization" in (server.requests[0]?.headers ?? {}));
  } finally {
    await server.close();
  }
});

Deno.test("only the one fenced address is ever fetched, however many steps run", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  try {
    const { provider, fetched } = providerFor(server.address);
    await collect(provider, MOVE_TOOL_REQUEST);
    await collect(provider, MOVE_TOOL_REQUEST);
    assertEquals(fetched.length, 2);
    for (const url of fetched) assert(url.startsWith(server.address), url);
  } finally {
    await server.close();
  }
});
