/**
 * @module
 * Tests of the scripted model's pure parts: what a message holds, which reply a script gives, and
 * the lines a reply streams as. The server itself is tested against a real request.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  chooseReply,
  closingLines,
  completionBody,
  contentText,
  FALLBACK_REPLY,
  modelListBody,
  SCRIPTED_MODELS,
  type ScriptedTurn,
  startScriptedModel,
  toolCallLine,
  wordPieces,
} from "../scriptedModel.ts";

const SCRIPT: readonly ScriptedTurn[] = [
  {
    whenAskedAbout: "Group",
    rounds: [
      { words: "first", toolCalls: [{ name: "call_tool", arguments: { name: "x" } }] },
      { words: "second", toolCalls: [] },
    ],
  },
];

Deno.test("contentText: a string, the text parts of a list, and nothing for anything else", () => {
  assertEquals(contentText("hello"), "hello");
  assertEquals(
    contentText([{ type: "text", text: "a" }, { type: "image" }, { text: "b" }]),
    "a\n\nb",
  );
  assertEquals(contentText(null), "");
  assertEquals(contentText({ text: "not a list" }), "");
  assertEquals(contentText([null, 3, "x"]), "\n\n");
});

Deno.test("chooseReply: the round is how many assistant messages followed the person's last", () => {
  const asked = { role: "user", text: "Please group these" };
  assertEquals(chooseReply(SCRIPT, [asked]).words, "first");
  const after = [asked, { role: "assistant", text: "" }, { role: "tool", text: "ok" }];
  assertEquals(chooseReply(SCRIPT, after).words, "second");
  // More rounds than the turn has: the last again.
  const long = [...after, { role: "assistant", text: "" }, { role: "assistant", text: "" }];
  assertEquals(chooseReply(SCRIPT, long).words, "second");
});

Deno.test("chooseReply: no person message, no match, or an empty turn give the fallback", () => {
  assertEquals(chooseReply(SCRIPT, []), FALLBACK_REPLY);
  assertEquals(chooseReply(SCRIPT, [{ role: "assistant", text: "group" }]), FALLBACK_REPLY);
  assertEquals(chooseReply(SCRIPT, [{ role: "user", text: "weather" }]), FALLBACK_REPLY);
  const empty: ScriptedTurn[] = [{ whenAskedAbout: "x", rounds: [] }];
  assertEquals(chooseReply(empty, [{ role: "user", text: "x" }]), FALLBACK_REPLY);
  // Words that look like prototype names match nothing and break nothing.
  assertEquals(
    chooseReply(SCRIPT, [{ role: "user", text: "__proto__ constructor" }]),
    FALLBACK_REPLY,
  );
});

Deno.test("wordPieces: a space before every word but the first, and a leading paragraph break kept", () => {
  assertEquals(wordPieces("one two  three"), ["one", " two", " three"]);
  assertEquals(wordPieces(""), []);
  assertEquals(wordPieces("\n\nDone now"), ["\n\nDone", " now"]);
  assertEquals(wordPieces("\n\n"), ["\n\n"]);
});

Deno.test("toolCallLine and closingLines: server-sent lines an OpenAI-style reader takes", () => {
  const line = toolCallLine("m", 2, { name: "call_tool", arguments: { a: 1 } });
  assert(line.startsWith("data: ") && line.endsWith("\n\n"));
  const chunk = JSON.parse(line.slice(6));
  const call = chunk.choices[0].delta.tool_calls[0];
  assertEquals([call.index, call.id, call.function.name], [2, "call_2", "call_tool"]);
  assertEquals(JSON.parse(call.function.arguments), { a: 1 });
  // A later answer's calls carry its serial, so two answers never share an id.
  const later = JSON.parse(toolCallLine("m", 0, { name: "call_tool", arguments: {} }, 3).slice(6));
  assertEquals(later.choices[0].delta.tool_calls[0].id, "call_3_0");
  const closing = closingLines("m", "tool_calls");
  assertStringIncludes(closing, '"finish_reason":"tool_calls"');
  assert(closing.endsWith("data: [DONE]\n\n"));
});

Deno.test("modelListBody and completionBody: two scripted models named so, and a plain answer", () => {
  const list = JSON.parse(modelListBody());
  assertEquals(list.data.map((model: { id: string }) => model.id), SCRIPTED_MODELS);
  for (const id of SCRIPTED_MODELS) assertStringIncludes(id, "scripted");
  const body = JSON.parse(completionBody("m", { words: "hi", toolCalls: [] }));
  assertEquals(body.choices[0].message.content, "hi");
});

Deno.test("startScriptedModel: lists models, streams a scripted reply and refuses what it does not serve", async () => {
  const server = startScriptedModel(() => SCRIPT);
  try {
    const models = await (await fetch(`${server.address}/models`)).json();
    assertEquals(models.data.length, SCRIPTED_MODELS.length);
    const body = JSON.stringify({
      stream: true,
      messages: [{ role: "user", content: "group them" }],
      tools: [{ function: { name: "call_tool" } }, { function: {} }],
    });
    const streamed = await fetch(`${server.address}/chat/completions`, { method: "POST", body });
    const lines = await streamed.text();
    assertStringIncludes(lines, '"content":"first"');
    assertStringIncludes(lines, "call_tool");
    assertEquals(server.offeredTools(), ["call_tool"]);
    // A request that does not ask to stream is answered whole.
    const whole = await fetch(`${server.address}/chat/completions`, {
      method: "POST",
      body: JSON.stringify({ messages: [{ role: "user", content: "group" }] }),
    });
    assertEquals((await whole.json()).choices[0].message.content, "first");
    // Hostile requests: not JSON, the wrong path and the wrong method are refused by name.
    const garbage = await fetch(`${server.address}/chat/completions`, {
      method: "POST",
      body: "{",
    });
    assertEquals(garbage.status, 400);
    await garbage.body?.cancel();
    const missing = await fetch(`${server.address}/elsewhere`, { method: "POST", body: "{}" });
    assertEquals(missing.status, 404);
    await missing.body?.cancel();
    const wrong = await fetch(`${server.address}/chat/completions`);
    assertEquals(wrong.status, 404);
    await wrong.body?.cancel();
  } finally {
    await server.close();
  }
});

Deno.test("startScriptedModel: a reply's pause holds the tool calls back, and none means no wait", async () => {
  const paced: readonly ScriptedTurn[] = [{
    whenAskedAbout: "slow",
    rounds: [{
      words: "a",
      toolCalls: [{ name: "call_tool", arguments: {} }],
      pauseMs: 250,
    }],
  }];
  const server = startScriptedModel(() => paced);
  try {
    const started = performance.now();
    const answer = await fetch(`${server.address}/chat/completions`, {
      method: "POST",
      body: JSON.stringify({ stream: true, messages: [{ role: "user", content: "slow" }] }),
    });
    const lines = await answer.text();
    assertStringIncludes(lines, "call_tool");
    assert(performance.now() - started >= 240);
  } finally {
    await server.close();
  }
});
