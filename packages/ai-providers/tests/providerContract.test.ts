/**
 * @module
 * Contract tests for the SDK adapter against recorded fixtures (ADR-0530 decision 5): the OpenAI
 * shape, OpenRouter, an Ollama-shaped server, an LM Studio-shaped server and Anthropic's messages
 * API. Each kind streams text and runs a tool call through the fenced `fetch`; a server with no
 * tool calling, with no streamed usage and with no streaming at all is used for what it can do and
 * the step says so. No live key or live service is used.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { isNotoriousError } from "@notorious/validation/errors";
import { fixtureAnswer, startFixtureServer } from "./fixtureServer.ts";
import {
  bodyOf,
  collect,
  MOVE_TOOL_REQUEST,
  providerFor,
  sseOf,
  textOf,
  toolCallStream,
} from "./support.ts";
import type { ProviderMessage } from "../src/providerTypes.ts";
import type { SdkKind } from "../src/sdkAdapter.ts";

interface Contract {
  readonly name: string;
  readonly kind: SdkKind;
  readonly text: string;
  readonly toolCall: string;
  readonly said: string;
  readonly path: string;
  readonly usage: boolean;
}

const CONTRACTS: readonly Contract[] = [
  {
    name: "OpenAI",
    kind: "openai-compatible",
    text: "openaiText.sse",
    toolCall: "openaiToolCall.sse",
    said: "The board has three notes.",
    path: "/v1/chat/completions",
    usage: true,
  },
  {
    name: "OpenRouter",
    kind: "openai-compatible",
    text: "openrouterText.sse",
    toolCall: "openaiToolCall.sse",
    said: "Hello there.",
    path: "/v1/chat/completions",
    usage: true,
  },
  {
    name: "Ollama",
    kind: "openai-compatible",
    text: "ollamaText.sse",
    toolCall: "ollamaToolCall.sse",
    said: "Three notes.",
    path: "/v1/chat/completions",
    usage: true,
  },
  {
    name: "LM Studio",
    kind: "openai-compatible",
    text: "lmStudioText.sse",
    toolCall: "lmStudioToolCall.sse",
    said: "Two frames.",
    path: "/v1/chat/completions",
    usage: true,
  },
  {
    name: "Anthropic",
    kind: "anthropic",
    text: "anthropicText.sse",
    toolCall: "anthropicToolCall.sse",
    said: "Hello world.",
    path: "/v1/messages",
    usage: true,
  },
];

for (const contract of CONTRACTS) {
  Deno.test(`${contract.name}: streams its words in pieces, finishes and reports usage`, async () => {
    // Pieces of 23 characters cut events in the middle, as a network does.
    const server = startFixtureServer(() => fixtureAnswer(contract.text, { pieceSize: 23 }));
    try {
      const { provider, fetched } = providerFor(server.address, contract.kind, "key-for-the-test");
      const { events, error } = await collect(provider, MOVE_TOOL_REQUEST);
      assertEquals(error, undefined);
      assertEquals(textOf(events), contract.said);
      assertEquals(events.at(-1), { type: "end", outcome: "answered" });
      assertFalse(
        events.some((event) => event.type === "notice"),
        "usage was streamed, so no notice about it",
      );
      assertEquals(server.requests.length, 1);
      assertEquals(server.requests[0]?.path, contract.path);
      assertEquals(fetched.length, 1, "one request, to the one address");
    } finally {
      await server.close();
    }
  });

  Deno.test(`${contract.name}: a tool call arrives whole, named and with its input read`, async () => {
    const server = startFixtureServer(() => fixtureAnswer(contract.toolCall, { pieceSize: 17 }));
    try {
      const { provider } = providerFor(server.address, contract.kind, "key-for-the-test");
      const { calls, error } = await collect(provider, MOVE_TOOL_REQUEST);
      assertEquals(error, undefined);
      const call = calls[0];
      assert(call !== undefined);
      assertEquals(call.name, "board_block_move");
      assertEquals(call.input["id"], "b1");
      assert(typeof call.input["x"] === "number");
      const sent = bodyOf(server.requests[0]?.body ?? "{}");
      assert(JSON.stringify(sent["tools"]).includes("board_block_move"), "the tool was offered");
      assert(server.requests[0]?.body.includes("Move the block b1"), "the message was sent");
    } finally {
      await server.close();
    }
  });
}

Deno.test("a streaming request asks for streaming and usage, as OpenAI-style servers take it", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  try {
    const { provider } = providerFor(server.address);
    await collect(provider, MOVE_TOOL_REQUEST);
    const sent = bodyOf(server.requests[0]?.body ?? "{}");
    assertEquals(sent["stream"], true);
    assertEquals(JSON.stringify(sent["stream_options"]), '{"include_usage":true}');
  } finally {
    await server.close();
  }
});

Deno.test("a model with no key sends no authorization header; a keyed one sends it alone", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  try {
    await collect(
      providerFor(server.address, "openai-compatible", null).provider,
      MOVE_TOOL_REQUEST,
    );
    await collect(
      providerFor(server.address, "openai-compatible", "sk-test-123").provider,
      MOVE_TOOL_REQUEST,
    );
    assertFalse("authorization" in (server.requests[0]?.headers ?? {}), "no header for no key");
    assertEquals(server.requests[1]?.headers["authorization"], "Bearer sk-test-123");
    assertFalse(server.requests[1]?.body.includes("sk-test-123"), "the key is in no body");
  } finally {
    await server.close();
  }
});

Deno.test("Anthropic's key goes in x-api-key and its version header is sent", async () => {
  const server = startFixtureServer(() => fixtureAnswer("anthropicText.sse"));
  try {
    await collect(
      providerFor(server.address, "anthropic", "sk-ant-test").provider,
      MOVE_TOOL_REQUEST,
    );
    assertEquals(server.requests[0]?.headers["x-api-key"], "sk-ant-test");
    assertEquals(server.requests[0]?.headers["anthropic-version"], "2023-06-01");
    assertFalse("authorization" in (server.requests[0]?.headers ?? {}));
  } finally {
    await server.close();
  }
});

Deno.test("no tool calling: the turn says so once, answers without tools and never offers them again", async () => {
  const server = startFixtureServer(async (request) =>
    request.body.includes('"tools"')
      ? await fixtureAnswer("ollamaNoTools.json", { status: 400 })
      : await fixtureAnswer("ollamaText.sse")
  );
  try {
    const { provider } = providerFor(server.address);
    const first = await collect(provider, MOVE_TOOL_REQUEST);
    assertEquals(first.error, undefined);
    assertEquals(first.events[0], { type: "notice", notice: "no-tools" });
    assertEquals(textOf(first.events), "Three notes.");
    assertEquals(server.requests.length, 2, "one refused, one answered");
    const second = await collect(provider, MOVE_TOOL_REQUEST);
    assertEquals(textOf(second.events), "Three notes.");
    assertFalse(
      second.events.some((event) => event.type === "notice" && event.notice === "no-tools"),
    );
    assertEquals(server.requests.length, 3, "the third request is the only one of the second step");
    assertFalse(server.requests[2]?.body.includes('"tools"'), "no tool is offered again");
  } finally {
    await server.close();
  }
});

Deno.test("a 400 that only mentions tools is refused honestly and the tools stay on", async () => {
  const server = startFixtureServer(() => ({
    status: 400,
    contentType: "application/json",
    body: '{"error":{"message":"Invalid function name in tools[0]: must match the pattern"}}',
  }));
  try {
    const { provider } = providerFor(server.address);
    const first = await collect(provider, MOVE_TOOL_REQUEST);
    assert(isNotoriousError(first.error, "model.rejected"));
    assertFalse(first.events.some((event) => event.type === "notice"));
    await collect(provider, MOVE_TOOL_REQUEST);
    assertEquals(server.requests.length, 2, "no retry without tools");
    assert(server.requests[1]?.body.includes('"tools"'), "the tools are still offered");
  } finally {
    await server.close();
  }
});

Deno.test("a finish the server words oddly, with no words, is not mistaken for no streaming", async () => {
  const body = sseOf([{
    id: "c",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: "weird_reason" }],
  }]);
  const server = startFixtureServer(() => ({ contentType: "text/event-stream", body }));
  try {
    const { events, error } = await collect(
      providerFor(server.address).provider,
      MOVE_TOOL_REQUEST,
    );
    assertEquals(error, undefined);
    assertEquals(server.requests.length, 1, "no second request");
    assertFalse(events.some((event) => event.type === "notice" && event.notice === "no-streaming"));
    assertEquals(events.at(-1), { type: "end", outcome: "answered" });
  } finally {
    await server.close();
  }
});

Deno.test("a call id longer than the history keeps is refused, never passed to the gateway", async () => {
  const body = toolCallStream("board_block_move", "{}").replace("call_1", "x".repeat(200));
  const server = startFixtureServer(() => ({ contentType: "text/event-stream", body }));
  try {
    const { events, calls } = await collect(
      providerFor(server.address).provider,
      MOVE_TOOL_REQUEST,
    );
    assertEquals(calls, [], "the gateway was never asked");
    assert(events.some((event) => event.type === "step.end" && event.outcome === "refused"));
  } finally {
    await server.close();
  }
});

Deno.test("a client error that is not about tools is an honest refusal, not a retry", async () => {
  const server = startFixtureServer(() => ({
    status: 400,
    contentType: "application/json",
    body: '{"error":{"message":"model not found"}}',
  }));
  try {
    const { events, error } = await collect(
      providerFor(server.address).provider,
      MOVE_TOOL_REQUEST,
    );
    assertEquals(events.map((event) => event.type), ["end"]);
    assert(isNotoriousError(error, "model.rejected"));
    assertEquals(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

Deno.test("no streamed usage: the notice comes once per model", async () => {
  const server = startFixtureServer(() => fixtureAnswer("openaiNoUsage.sse"));
  try {
    const { provider } = providerFor(server.address);
    const first = await collect(provider, MOVE_TOOL_REQUEST);
    const notices = first.events.filter((event) => event.type === "notice");
    assertEquals(notices, [{ type: "notice", notice: "no-streaming-usage" }]);
    assertEquals(first.events.at(-1), { type: "end", outcome: "answered" });
    assertEquals(textOf(first.events), "Fine answer.");
    const second = await collect(provider, MOVE_TOOL_REQUEST);
    assertFalse(second.events.some((event) => event.type === "notice"), "said once");
  } finally {
    await server.close();
  }
});

Deno.test("no streaming at all: the reply is read whole, once more without streaming, and says so", async () => {
  const server = startFixtureServer(() => fixtureAnswer("nonStreaming.json"));
  try {
    const { events, error } = await collect(
      providerFor(server.address).provider,
      MOVE_TOOL_REQUEST,
    );
    assertEquals(error, undefined);
    assertEquals(events[0], { type: "notice", notice: "no-streaming" });
    assertEquals(textOf(events), "A whole reply at once.");
    assertEquals(events.at(-1), { type: "end", outcome: "answered" });
    assertEquals(server.requests.length, 2);
    assertEquals(bodyOf(server.requests[1]?.body ?? "{}")["stream"], undefined);
  } finally {
    await server.close();
  }
});

Deno.test("a tool call that ends with finish stop (Ollama's habit) is still a tool call", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaToolCall.sse"));
  try {
    const { calls } = await collect(providerFor(server.address).provider, MOVE_TOOL_REQUEST);
    assertEquals(calls.length, 1, "the call was run although the server said stop");
  } finally {
    await server.close();
  }
});

Deno.test("a conversation with a call and its result is sent in the server's shape", async () => {
  // The history holds each role once, as the second request of a turn does.
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  try {
    const { provider } = providerFor(server.address);
    const call = { id: "call_1", name: "board_block_move", input: { id: "b1", x: 1 } };
    const messages: ProviderMessage[] = [
      { role: "system", text: "You help." },
      { role: "user", text: "Move it." },
      { role: "assistant", text: "", toolCalls: [call] },
      { role: "tool", toolCallId: "call_1", toolName: "board_block_move", text: "moved" },
    ];
    await collect(provider, { ...MOVE_TOOL_REQUEST, messages });
    const sent = bodyOf(server.requests[0]?.body ?? "{}");
    const roles = JSON.stringify(sent["messages"]);
    for (const role of ["system", "user", "assistant", "tool"]) {
      assert(roles.includes(`"role":"${role}"`));
    }
    assert(roles.includes('"tool_call_id":"call_1"'));
  } finally {
    await server.close();
  }
});
