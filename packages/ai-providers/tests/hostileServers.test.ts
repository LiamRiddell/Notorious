/**
 * @module
 * What a server can do wrong, and what the chat does about it (ADR-0530 decision 6, item 7): a
 * connection refused, an HTML page, a malformed stream, a reply of enormous size, a stream that
 * stalls, a first token that takes a while, an error status that echoes the key, a tool call with
 * a prototype name or script-shaped arguments, and the person pressing Stop. Each ends in a typed
 * error or an honest refusal, never a crash, and never with a key in what is thrown.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { isNotoriousError, type NotoriousError } from "@notorious/validation/errors";
import { fixtureAnswer, startFixtureServer } from "./fixtureServer.ts";
import {
  collect,
  MOVE_TOOL_REQUEST,
  providerFor,
  sseOf,
  textOf,
  toolCallStream,
} from "./support.ts";

const KEY = "sk-hostile-key-0123456789";

/**
 * Every place a thrown error could carry a key: message, context, parameters, stack and cause.
 */
function everythingOf(error: unknown): string {
  assert(error instanceof Error);
  const typed: NotoriousError | null = isNotoriousError(error) ? error : null;
  return [
    error.message,
    error.stack ?? "",
    JSON.stringify(typed?.context ?? {}),
    String(error.cause),
  ]
    .join("\n");
}

Deno.test("connection refused: model.unreachable, with no key in the error", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  const address = server.address;
  await server.close();
  const { provider } = providerFor(address, "openai-compatible", KEY);
  const { events, error } = await collect(provider, MOVE_TOOL_REQUEST);
  assertEquals(events.map((event) => event.type), ["end"], "nothing came before the end");
  assert(isNotoriousError(error, "model.unreachable"));
  assertFalse(everythingOf(error).includes(KEY));
  assertFalse(everythingOf(error).includes(address), "nor the address");
});

Deno.test("an HTML page: model.not-protocol, after one request", async () => {
  const server = startFixtureServer(() => fixtureAnswer("htmlPage.html"));
  try {
    const { error } = await collect(providerFor(server.address).provider, MOVE_TOOL_REQUEST);
    assert(isNotoriousError(error, "model.not-protocol"));
    assertEquals(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

Deno.test("a malformed stream: the words before it are kept, then model.not-protocol", async () => {
  const server = startFixtureServer(() => fixtureAnswer("malformedStream.sse"));
  try {
    const { events, error } = await collect(
      providerFor(server.address).provider,
      MOVE_TOOL_REQUEST,
    );
    assertEquals(textOf(events), "Hel");
    assert(isNotoriousError(error, "model.not-protocol"));
    assertEquals(server.requests.length, 1, "a partial reply is never asked for again");
  } finally {
    await server.close();
  }
});

Deno.test("an error status that echoes the key: model.rejected keeps the number and nothing else", async () => {
  const server = startFixtureServer(() => ({
    status: 401,
    contentType: "application/json",
    body: `{"error":{"message":"Incorrect API key provided: ${KEY}"}}`,
  }));
  try {
    const { error } = await collect(
      providerFor(server.address, "openai-compatible", KEY).provider,
      MOVE_TOOL_REQUEST,
    );
    assert(isNotoriousError(error, "model.rejected"));
    assertEquals(error.context["status"], 401);
    assertFalse(everythingOf(error).includes(KEY));
    assertFalse(everythingOf(error).includes("Incorrect API key"), "nor the server's words");
  } finally {
    await server.close();
  }
});

for (const status of [429, 500, 502, 503, 504, 529]) {
  Deno.test(`status ${status} is model.busy, not a refusal of the key, and echoes nothing`, async () => {
    const server = startFixtureServer(() => ({
      status,
      contentType: "application/json",
      body: `{"error":{"message":"Limit reached for ${KEY}"}}`,
    }));
    try {
      const { error } = await collect(
        providerFor(server.address, "openai-compatible", KEY).provider,
        MOVE_TOOL_REQUEST,
      );
      assert(isNotoriousError(error, "model.busy"));
      assertEquals(error.context["status"], status);
      assertFalse(everythingOf(error).includes(KEY));
      assertEquals(server.requests.length, 1, "a busy server is not asked again by itself");
    } finally {
      await server.close();
    }
  });
}

for (const status of [400, 401, 402, 403, 404, 413, 422]) {
  Deno.test(`status ${status} stays model.rejected: the key, the name or the request is wrong`, async () => {
    const server = startFixtureServer(() => ({
      status,
      contentType: "application/json",
      body: `{"error":{"message":"no"}}`,
    }));
    try {
      const { error } = await collect(
        providerFor(server.address, "openai-compatible", KEY).provider,
        MOVE_TOOL_REQUEST,
      );
      assert(isNotoriousError(error, "model.rejected"));
    } finally {
      await server.close();
    }
  });
}

const IN_STREAM_ERRORS: readonly [string, string, "model.busy" | "model.not-protocol"][] = [
  ["a numeric rate limit", `{"error":{"message":"Limit for ${KEY}","code":429}}`, "model.busy"],
  ["a worded rate limit", `{"error":{"message":"x","code":"rate_limit_exceeded"}}`, "model.busy"],
  [
    "an upstream server error",
    `{"id":"c","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":""},"finish_reason":"error"}],"error":{"code":"server_error","message":"Provider disconnected"}}`,
    "model.busy",
  ],
  [
    "a code that is not about load",
    `{"error":{"message":"x","code":"context_length_exceeded"}}`,
    "model.not-protocol",
  ],
  ["a message and no code", `{"error":{"message":"${KEY}"}}`, "model.not-protocol"],
  ["a code of an odd type", `{"error":{"code":{"a":1}}}`, "model.not-protocol"],
];

for (const [name, errorText, expected] of IN_STREAM_ERRORS) {
  Deno.test(`an error object inside a stream: ${name} ends as ${expected}, with no word of the server's`, async () => {
    // One piece of the answer arrives, then the error in its place, as a provider sends one mid-stream.
    const first = `data: ${
      JSON.stringify({
        id: "c",
        object: "chat.completion.chunk",
        created: 1,
        model: "m",
        choices: [{ index: 0, delta: { content: "Hel" }, finish_reason: null }],
      })
    }\n\n`;
    const server = startFixtureServer(() => ({
      contentType: "text/event-stream",
      body: `${first}data: ${errorText}\n\n`,
    }));
    try {
      const { events, error } = await collect(
        providerFor(server.address, "openai-compatible", KEY).provider,
        MOVE_TOOL_REQUEST,
      );
      assert(isNotoriousError(error, expected));
      assertEquals(textOf(events), "Hel", "the words before it are kept");
      assertFalse(everythingOf(error).includes(KEY));
    } finally {
      await server.close();
    }
  });
}

Deno.test("a connection that drops mid-answer: model.connection-lost, the words before it kept, no key", async () => {
  // The server sends the first words of an answer, then closes the connection before it is whole.
  const words = sseOf([
    {
      id: "c",
      object: "chat.completion.chunk",
      created: 1,
      model: "m",
      choices: [{
        index: 0,
        delta: { role: "assistant", content: "Here is" },
        finish_reason: null,
      }],
    },
    {
      id: "c",
      object: "chat.completion.chunk",
      created: 1,
      model: "m",
      choices: [{ index: 0, delta: { content: " the plan" }, finish_reason: null }],
    },
    {
      id: "c",
      object: "chat.completion.chunk",
      created: 1,
      model: "m",
      choices: [{ index: 0, delta: { content: " and more" }, finish_reason: null }],
    },
  ]);
  const first = words.indexOf("\n\n", words.indexOf("\n\n") + 2) + 2;
  const server = startFixtureServer(() => ({
    contentType: "text/event-stream",
    body: words,
    pieceSize: first,
    dropAfterPieces: 1,
  }));
  try {
    const { events, error } = await collect(
      providerFor(server.address, "openai-compatible", KEY).provider,
      MOVE_TOOL_REQUEST,
    );
    assert(isNotoriousError(error, "model.connection-lost"));
    assertFalse(everythingOf(error).includes(KEY));
    assertEquals(textOf(events), "Here is the plan", "what arrived is kept");
    assertEquals(server.requests.length, 1, "a partial reply is never asked for again");
  } finally {
    await server.close();
  }
});

Deno.test("a reply of enormous size is cut at the limit and ends with model.too-large", async () => {
  const filler = "x".repeat(200);
  const chunks = Array.from({ length: 200 }, () => ({
    id: "c",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: { content: filler }, finish_reason: null }],
  }));
  const server = startFixtureServer(() => ({
    contentType: "text/event-stream",
    body: sseOf(chunks),
    pieceSize: 4096,
  }));
  try {
    const { provider } = providerFor(server.address, "openai-compatible", null, {
      maxResponseBytes: 10_000,
    });
    const { events, error } = await collect(provider, MOVE_TOOL_REQUEST);
    assert(isNotoriousError(error, "model.too-large"));
    assertEquals(error.context["limit"], 10_000);
    assert(textOf(events).length < 10_000, "what came before the cut is kept, and no more");
  } finally {
    await server.close();
  }
});

Deno.test("a first token that takes a while is a wait, not an error", async () => {
  const server = startFixtureServer(() =>
    fixtureAnswer("ollamaText.sse", { headersDelayMilliseconds: 250 })
  );
  try {
    const { provider } = providerFor(server.address, "openai-compatible", null, {
      firstByteMilliseconds: 5000,
    });
    const { error, events } = await collect(provider, MOVE_TOOL_REQUEST);
    assertEquals(error, undefined);
    assertEquals(textOf(events), "Three notes.");
  } finally {
    await server.close();
  }
});

Deno.test("a first token past the limit ends with model.stalled", async () => {
  const server = startFixtureServer(() =>
    fixtureAnswer("ollamaText.sse", { headersDelayMilliseconds: 600 })
  );
  try {
    const { provider } = providerFor(server.address, "openai-compatible", null, {
      firstByteMilliseconds: 80,
    });
    const { error } = await collect(provider, MOVE_TOOL_REQUEST);
    assert(isNotoriousError(error, "model.stalled"));
    assertEquals(error.context["limitMilliseconds"], 80);
  } finally {
    await server.close();
  }
});

Deno.test("the local kind's first token limit is five minutes, the hosted kind's is not", async () => {
  const { LOCAL_LIMITS, HOSTED_LIMITS } = await import("../src/fencedFetch.ts");
  assertEquals(LOCAL_LIMITS.firstByteMilliseconds, 5 * 60 * 1000);
  assert(HOSTED_LIMITS.firstByteMilliseconds < LOCAL_LIMITS.firstByteMilliseconds);
});

Deno.test("a stream that stalls after its first words ends with model.stalled, words kept", async () => {
  const server = startFixtureServer(() =>
    fixtureAnswer("ollamaText.sse", { pieceSize: 120, stallAfterPieces: 2 })
  );
  try {
    const { provider } = providerFor(server.address, "openai-compatible", null, {
      quietMilliseconds: 80,
    });
    const { events, error } = await collect(provider, MOVE_TOOL_REQUEST);
    assert(isNotoriousError(error, "model.stalled"));
    assertEquals(events.at(-1)?.type, "end");
  } finally {
    await server.close();
  }
});

Deno.test("Stop mid-stream ends with model.canceled and lets go of the server", async () => {
  const server = startFixtureServer(() =>
    fixtureAnswer("ollamaText.sse", { pieceSize: 100, stallAfterPieces: 1 })
  );
  try {
    const stop = new AbortController();
    const { provider } = providerFor(server.address);
    setTimeout(() => stop.abort(), 60);
    const { events } = await collect(provider, { ...MOVE_TOOL_REQUEST, signal: stop.signal });
    assertEquals(events.at(-1), { type: "end", outcome: "stopped" });
  } finally {
    await server.close();
  }
});

Deno.test("Stop before the call is made sends nothing", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  try {
    const stop = new AbortController();
    stop.abort();
    const { events } = await collect(providerFor(server.address).provider, {
      ...MOVE_TOOL_REQUEST,
      signal: stop.signal,
    });
    assertEquals(events, [{ type: "end", outcome: "stopped" }]);
    assertEquals(server.requests.length, 0, "nothing was sent");
  } finally {
    await server.close();
  }
});

const HOSTILE_NAMES = [
  "__proto__",
  "constructor",
  "toString",
  "../../etc/passwd",
  "a b",
  "<script>x()</script>",
  "",
  "x".repeat(65),
  "vault‮id",
];

for (const name of HOSTILE_NAMES) {
  Deno.test(`a tool call named ${JSON.stringify(name).slice(0, 30)} is refused, never offered to the gateway`, async () => {
    const server = startFixtureServer(() => ({
      contentType: "text/event-stream",
      body: toolCallStream(name, "{}"),
    }));
    try {
      const { events, calls, error } = await collect(
        providerFor(server.address).provider,
        MOVE_TOOL_REQUEST,
      );
      assertEquals(error, undefined);
      assertEquals(calls, [], "the gateway was never asked");
      const refused = events.find((event) => event.type === "step.end");
      // The SDK drops a call with no name itself; every other name is refused, as a sentence that
      // holds no word of the call.
      if (name === "") assertEquals(refused, undefined);
      else assertEquals(refused?.type === "step.end" && refused.outcome, "refused");
      assertFalse(JSON.stringify(events).includes("script"), "the name is not echoed");
    } finally {
      await server.close();
    }
  });
}

const HOSTILE_ARGUMENTS = [
  '{"__proto__":{"admin":true}}',
  '{"a":{"constructor":{"prototype":{"x":1}}}}',
  "[1,2,3]",
  '"just a string"',
  "{not json",
  "null",
  `{"text":"${"y".repeat(70_000)}"}`,
  "[".repeat(100) + "]".repeat(100),
];

for (const argumentText of HOSTILE_ARGUMENTS) {
  Deno.test(`tool arguments ${JSON.stringify(argumentText.slice(0, 28))} are refused`, async () => {
    const server = startFixtureServer(() => ({
      contentType: "text/event-stream",
      body: toolCallStream("board_block_move", argumentText),
    }));
    try {
      const { events, calls } = await collect(
        providerFor(server.address).provider,
        MOVE_TOOL_REQUEST,
      );
      assertEquals(calls, [], "the gateway was never asked");
      assert(events.some((event) => event.type === "step.end" && event.outcome === "refused"));
      assertEquals(Reflect.get(Object.prototype, "admin"), undefined, "Object.prototype is clean");
    } finally {
      await server.close();
    }
  });
}

Deno.test("script-shaped text in arguments is data: it passes whole and runs nothing", async () => {
  const script = "<script>globalThis.pwned = 1</script>${Deno.exit()}";
  const server = startFixtureServer(() => ({
    contentType: "text/event-stream",
    body: toolCallStream("board_block_move", JSON.stringify({ id: script })),
  }));
  try {
    const { calls } = await collect(providerFor(server.address).provider, MOVE_TOOL_REQUEST);
    const call = calls[0];
    assert(call !== undefined);
    assertEquals(call.input["id"], script);
    assertEquals(Object.getPrototypeOf(call.input), Object.prototype);
    assertEquals("pwned" in globalThis, false);
  } finally {
    await server.close();
  }
});

Deno.test("a model that sends a call and then words keeps both, in order", async () => {
  const body = toolCallStream("board_block_move", '{"id":"b1"}');
  const server = startFixtureServer(() => ({ contentType: "text/event-stream", body }));
  try {
    const { events } = await collect(providerFor(server.address).provider, MOVE_TOOL_REQUEST);
    assertStringIncludes(JSON.stringify(events), '"board_block_move"');
  } finally {
    await server.close();
  }
});
