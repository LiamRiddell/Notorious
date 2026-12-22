/**
 * @module
 * Tools in the provider adapter and on the way to it (#1441, ADR-0337): a call offers tools as
 * functions in the chat completions shape, the conversation carries the model's tool calls and
 * each result named by its call's id, and a reply's tool calls are read with their ids, names and
 * arguments checked. A reply whose calls do not fit is unreadable, never half read. The model
 * worker's message and the outcome the host answers carry the tools and the calls, read against
 * the same schemas; a made-up call in an outcome makes it unreachable.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  chatCompletionsProvider,
  type Fetcher,
  MAX_MODEL_TOOL_CALLS,
  MAX_MODEL_TOOLS,
  MAX_REQUEST_TEXT,
  MAX_TOOL_ARGUMENTS,
  type ModelCall,
  type ModelTool,
  replyText,
  requestBody,
  wireMessage,
  withinLimits,
} from "../src/modelProvider.ts";
import { handleModelMessage, MODEL_COMPLETE, type ModelReply } from "../src/modelCall.ts";
import { readOutcome } from "../src/modelSourcePort.ts";
import { RUN_TOOLS } from "../src/agentToolCalls.ts";

const KEY = "sk-SECRETKEY-0123456789";
const ENDPOINT = "https://models.example.com/v1";
const UNREADABLE = "The provider answered with something Notorious could not read.";

/**
 * A tool call in the provider's shape.
 */
function wireCall(id: unknown, name: unknown, args: unknown = "{}") {
  return { id, type: "function", function: { name, arguments: args } };
}

/**
 * A reply whose first message asks for `calls`, with `content` beside them.
 */
function replyWith(calls: unknown, content: unknown = null): string {
  return JSON.stringify({ choices: [{ message: { content, tool_calls: calls } }] });
}

/**
 * A call that offers the run's two tools, with a conversation that already used one.
 */
function aCall(): ModelCall {
  return {
    endpoint: ENDPOINT,
    model: "gpt",
    key: KEY,
    tools: RUN_TOOLS,
    messages: [
      { role: "system", content: "Be brief." },
      { role: "user", content: "Add a sticky" },
      { role: "assistant", content: "", calls: [{ id: "c1", name: "call_tool", arguments: "{}" }] },
      { role: "tool", call: "c1", content: "RESULT call_tool\nDone.\nEND RESULT" },
    ],
  };
}

Deno.test("model tools: the request offers the tools as functions and writes calls and results in the provider's shape", () => {
  const body = JSON.parse(requestBody(aCall()));
  assertEquals(body.stream, false);
  assertEquals(body.tools.map((tool: { function: { name: string } }) => tool.function.name), [
    "describe_tool",
    "call_tool",
  ]);
  assertEquals(body.tools[0].type, "function");
  assertEquals(body.messages[2], {
    role: "assistant",
    content: null,
    tool_calls: [{ id: "c1", type: "function", function: { name: "call_tool", arguments: "{}" } }],
  });
  assertEquals(body.messages[3], {
    role: "tool",
    tool_call_id: "c1",
    content: "RESULT call_tool\nDone.\nEND RESULT",
  });
  // A call without tools sends none, and a reply with no calls is written as plain text.
  const plain = JSON.parse(requestBody({ ...aCall(), tools: [] }));
  assertFalse("tools" in plain);
  assertEquals(wireMessage({ role: "assistant", content: "Hi" }), {
    role: "assistant",
    content: "Hi",
  });
  // The key is never in the body.
  assertFalse(requestBody(aCall()).includes(KEY));
});

Deno.test("model tools: a reply's tool calls are read with the text beside them", () => {
  const calls = [wireCall("call_1", "call_tool", '{"name":"board_list","arguments":{}}')];
  assertEquals(replyText(replyWith(calls)), {
    ok: true,
    text: "",
    calls: [{ id: "call_1", name: "call_tool", arguments: '{"name":"board_list","arguments":{}}' }],
  });
  assertEquals(replyText(replyWith(calls, "Let me look."))?.ok, true);
  // No calls, or an empty list of them, is a plain reply; neither text nor calls says nothing.
  assertEquals(replyText(replyWith([], "Hi")), { ok: true, text: "Hi" });
  assertEquals(replyText(replyWith(null, "Hi")), { ok: true, text: "Hi" });
  assertEquals(replyText(replyWith(null, null)), { ok: false, reason: UNREADABLE });
  assertEquals(replyText(replyWith([], null)), { ok: false, reason: UNREADABLE });
  // Past MAX_MODEL_TOOL_CALLS the rest are left out.
  const many = Array.from({ length: 20 }, (_, index) => wireCall(`c${index}`, "call_tool"));
  const read = replyText(replyWith(many));
  assert(read.ok);
  assertEquals(read.calls?.length, MAX_MODEL_TOOL_CALLS);
});

Deno.test("model tools: hostile: a call whose id, name or arguments do not fit makes the reply unreadable", () => {
  const unreadable = [
    wireCall("has space", "call_tool"),
    wireCall("", "call_tool"),
    wireCall("c‮1", "call_tool"),
    wireCall("x".repeat(129), "call_tool"),
    wireCall("c1", "call tool"),
    wireCall("c1", "x".repeat(65)),
    wireCall("c1", "<script>"),
    wireCall("c1", "call_tool", "x".repeat(MAX_TOOL_ARGUMENTS + 1)),
    wireCall(12, "call_tool"),
    wireCall("c1", { name: "call_tool" }),
  ];
  for (const call of unreadable) {
    assertEquals(
      replyText(replyWith([call])),
      { ok: false, reason: UNREADABLE },
      JSON.stringify(call),
    );
  }
  // A list that is not a list, or calls with prototype names, read as text or as unreadable.
  assertEquals(replyText(replyWith("call_tool")), { ok: false, reason: UNREADABLE });
  assertEquals(replyText('{"choices":[{"message":{"tool_calls":[{"__proto__":{}}]}}]}').ok, false);
});

Deno.test("model tools: the adapter posts the tools and answers the calls, within its limits", async () => {
  const seen: string[] = [];
  const fetcher: Fetcher = (_url, request) => {
    seen.push(String(request.body));
    return Promise.resolve(Response.json({
      choices: [{ message: { content: null, tool_calls: [wireCall("c9", "describe_tool")] } }],
    }));
  };
  const outcome = await chatCompletionsProvider.complete(aCall(), fetcher);
  assertEquals(outcome, {
    ok: true,
    text: "",
    calls: [{ id: "c9", name: "describe_tool", arguments: "{}" }],
  });
  assert(seen[0]?.includes('"tool_call_id":"c1"'));
  // Too many tools, or tools that push the request past its limit, never reach the network.
  const tool: ModelTool = { name: "t", description: "d", parameters: {} };
  const tooMany = Array.from({ length: MAX_MODEL_TOOLS + 1 }, () => tool);
  assertFalse(withinLimits(aCall().messages, tooMany));
  const huge: ModelTool = { ...tool, description: "x".repeat(MAX_REQUEST_TEXT) };
  assertFalse(withinLimits(aCall().messages, [huge]));
  assert(withinLimits(aCall().messages, RUN_TOOLS));
  const refused = await chatCompletionsProvider.complete({ ...aCall(), tools: [huge] }, fetcher);
  assertEquals(refused, { ok: false, reason: "The request was not valid." });
  assertEquals(seen.length, 1);
  // A call's arguments count toward the limit.
  const long = { id: "c", name: "call_tool", arguments: "x".repeat(MAX_TOOL_ARGUMENTS) };
  const heavy = Array.from({ length: 5 }, () => ({
    role: "assistant" as const,
    content: "",
    calls: [long],
  }));
  assertFalse(withinLimits(heavy));
});

Deno.test("model tools: the worker's message carries the tools and the conversation, read against the schemas", async () => {
  const message = { type: "model.complete", id: 4, ...aCall() };
  assert(check(MODEL_COMPLETE, message).ok);
  const replies: ModelReply[] = [];
  let body = "";
  const fetcher: typeof fetch = (_url, request) => {
    body = String(request?.body);
    return Promise.resolve(Response.json({ choices: [{ message: { content: "Ok" } }] }));
  };
  assert(handleModelMessage(message, (reply) => replies.push(reply), fetcher));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(replies, [{ type: "model.completed", id: 4, outcome: { ok: true, text: "Ok" } }]);
  assert(body.includes('"name":"describe_tool"'));
  // A role the schema does not know, a tool result with no call, a tool named past the pattern
  // and a field nobody declared are refused by path, never with the key.
  const bad = [
    { ...message, messages: [{ role: "tool", content: "x" }] },
    { ...message, messages: [{ role: "developer", content: "x" }] },
    { ...message, tools: [{ name: "bad name", description: "", parameters: {} }] },
    { ...message, tools: [{ name: "t", description: "", parameters: [] }] },
    { ...message, messages: [{ role: "assistant", content: "", calls: "x" }] },
  ];
  for (const each of bad) {
    const posted: ModelReply[] = [];
    handleModelMessage(each, (reply) => posted.push(reply), fetcher);
    assertEquals(posted[0]?.type, "error", JSON.stringify(each.messages));
    assertFalse(JSON.stringify(posted).includes(KEY));
  }
});

Deno.test("model tools: an outcome from the host is read with its calls, and a made-up call makes it unreachable", async () => {
  const calls = [{ id: "c1", name: "call_tool", arguments: "{}" }];
  assertEquals(readOutcome({ ok: true, text: "x", calls }), { ok: true, text: "x", calls });
  assertEquals(readOutcome({ ok: true, text: "x", calls: [] }), { ok: true, text: "x" });
  const unreachable = { ok: false, reason: "The provider could not be reached." } as const;
  // An id with a space, a call with no arguments, calls that are not a list, and too many.
  for (
    const made of [
      [{ id: "c 1", name: "call_tool", arguments: "{}" }],
      [{ id: "c1", name: "call_tool" }],
      "call_tool",
      Array.from({ length: MAX_MODEL_TOOL_CALLS + 1 }, () => calls[0]),
    ]
  ) {
    assertEquals(readOutcome({ ok: true, text: "x", calls: made }), unreachable);
  }
  // Prototype words in every field read as a call or as unreachable, and touch nothing.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const read = readOutcome({
        ok: true,
        text: word,
        calls: [{ id: word, name: word, arguments: word }],
      });
      assert(read.ok || read.reason === unreachable.reason);
    }
  });
});
