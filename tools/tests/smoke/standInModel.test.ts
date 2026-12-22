/**
 * @module
 * Tests for the stand-in model server of the chat stream run (#3178): it lists its model, streams
 * a reply that reads back whole, counts the turns it was asked for, refuses what it does not serve
 * and a body that is too large, and listens on this computer alone.
 */
import { assert, assertEquals } from "@std/assert";
import { fieldsOf, list, read, text } from "@notorious/validation";
import { REPLY_PIECES, replyText, STAND_IN_MODEL } from "../../smoke/chatStreamPlan.ts";
import {
  boundedBody,
  endLines,
  MAX_REQUEST_CHARACTERS,
  modelListBody,
  pieceLine,
  startStandIn,
} from "../../smoke/standInModel.ts";

/**
 * The model list the stand-in answers, read.
 */
const MODEL_LIST = fieldsOf({ data: list(fieldsOf({ id: text({ max: 200 }) }), { max: 10 }) });

/**
 * The text a streamed body holds, read from its data lines.
 */
function textOf(body: string): string {
  let text = "";
  for (const line of body.split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const chunk: unknown = JSON.parse(line.slice(6));
    const choices = typeof chunk === "object" && chunk !== null
      ? Reflect.get(chunk, "choices")
      : [];
    const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
    const delta = typeof first === "object" && first !== null ? Reflect.get(first, "delta") : {};
    const content = typeof delta === "object" && delta !== null
      ? Reflect.get(delta, "content")
      : "";
    if (typeof content === "string") text += content;
  }
  return text;
}

Deno.test("the stand-in lists its one model and streams the whole reply", async () => {
  const standIn = startStandIn(0);
  try {
    assert(standIn.address.startsWith("http://127.0.0.1:"));
    const models = read(MODEL_LIST, await (await fetch(`${standIn.address}/models`)).json());
    assertEquals(models.data.map((model) => model.id), [STAND_IN_MODEL]);
    assertEquals(standIn.streaming(), false);
    const response = await fetch(`${standIn.address}/chat/completions`, {
      method: "POST",
      body: JSON.stringify({ model: STAND_IN_MODEL, stream: true, messages: [] }),
    });
    assertEquals(response.headers.get("content-type"), "text/event-stream");
    const body = await response.text();
    assertEquals(textOf(body), replyText());
    assert(body.trimEnd().endsWith("data: [DONE]"));
    assertEquals(standIn.finished(), true);
    assertEquals(standIn.streaming(), false);
    assertEquals(standIn.asked(), { turns: 1, streamed: 1 });
  } finally {
    await standIn.close();
  }
});

Deno.test("a turn that does not ask to stream is counted apart, and a body that is not JSON is a turn", async () => {
  const standIn = startStandIn(0);
  try {
    for (const body of ['{"stream":false}', "not json", '{"stream":"true"}', "[]"]) {
      await (await fetch(`${standIn.address}/chat/completions`, { method: "POST", body })).text();
    }
    assertEquals(standIn.asked(), { turns: 4, streamed: 0 });
  } finally {
    await standIn.close();
  }
});

Deno.test("the stand-in refuses what it does not serve", async () => {
  const standIn = startStandIn(0);
  try {
    // Each wrong method or path, then a body one character too large, is refused and not counted.
    const base = standIn.address;
    const refused: readonly (readonly [string, string])[] = [
      ["GET", "/chat/completions"],
      ["POST", "/models"],
      ["GET", "/../etc"],
      ["DELETE", "/models"],
      ["GET", "/__proto__"],
    ];
    for (const [method, path] of refused) {
      const response = await fetch(`${base}${path}`, { method });
      await response.body?.cancel();
      assertEquals(response.status, 404, `${method} ${path}`);
    }
    const large = await fetch(`${base}/chat/completions`, {
      method: "POST",
      body: "x".repeat(MAX_REQUEST_CHARACTERS + 1),
    });
    await large.body?.cancel();
    assertEquals(large.status, 413);
    assertEquals(standIn.asked().turns, 0);
  } finally {
    await standIn.close();
  }
});

// The fetch's body is cut by the close, so the test leaves it unread.
Deno.test({
  name: "closing the stand-in ends a reply that is still being sent",
  sanitizeResources: false,
  sanitizeOps: false,
}, async () => {
  const standIn = startStandIn(50);
  const response = await fetch(`${standIn.address}/chat/completions`, {
    method: "POST",
    body: JSON.stringify({ stream: true }),
  });
  await response.body?.getReader().read();
  assertEquals(standIn.streaming(), true);
  assertEquals(standIn.finished(), false);
  await standIn.close();
  assertEquals(standIn.finished(), false);
});

Deno.test("a client that cancels mid-reply ends the stream: streaming reads false", async () => {
  const standIn = startStandIn(20);
  try {
    const controller = new AbortController();
    const response = await fetch(`${standIn.address}/chat/completions`, {
      method: "POST",
      body: JSON.stringify({ stream: true }),
      signal: controller.signal,
    });
    const reader = response.body?.getReader();
    await reader?.read();
    assertEquals(standIn.streaming(), true);
    await reader?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEquals(standIn.streaming(), false);
    assertEquals(standIn.finished(), false);
    assert(standIn.sent() < 80);
  } finally {
    await standIn.close();
  }
});

Deno.test("closing the stand-in clears streaming at once", async () => {
  const standIn = startStandIn(20);
  const response = await fetch(`${standIn.address}/chat/completions`, {
    method: "POST",
    body: "{}",
  });
  await response.body?.getReader().read();
  await standIn.close();
  assertEquals(standIn.streaming(), false);
});

Deno.test("the body is read under the cap: a declared length is refused before reading", async () => {
  const declared = new Request("http://127.0.0.1/x", {
    method: "POST",
    body: "x",
    headers: { "content-length": String(MAX_REQUEST_CHARACTERS + 1) },
  });
  assertEquals(await boundedBody(declared), null);
  const unknown = new Request("http://127.0.0.1/x", {
    method: "POST",
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(MAX_REQUEST_CHARACTERS + 1)));
        controller.close();
      },
    }),
  });
  assertEquals(await boundedBody(unknown), null);
  assertEquals(
    await boundedBody(new Request("http://127.0.0.1/x", { method: "POST", body: "ok" })),
    "ok",
  );
  assertEquals(await boundedBody(new Request("http://127.0.0.1/x", { method: "POST" })), "");
});

Deno.test("the lines are the OpenAI streaming shape", () => {
  assert(pieceLine("a", false).startsWith('data: {"id":"chatcmpl-smoke"'));
  assert(pieceLine(null, true).includes('"finish_reason":"stop"'));
  assert(endLines().endsWith("data: [DONE]\n\n"));
  assertEquals(read(MODEL_LIST, JSON.parse(modelListBody())).data.length, 1);
  assert(REPLY_PIECES > 0);
});
