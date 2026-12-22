/**
 * @module
 * The provider adapter (#926, ADR-0207), against stand-ins for `fetch`: it posts one JSON request
 * with the key only in a header, never follows a redirect, reads a reply with a size cap and a
 * time limit, and turns every failure and every hostile answer into one of its fixed sentences.
 * Nothing a provider, a network error or the person wrote reaches those sentences, so neither
 * the key nor the address can leak through them.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  callAddress,
  chatCompletionsProvider,
  type Fetcher,
  MAX_REPLY_BYTES,
  MAX_REPLY_TEXT,
  MAX_REQUEST_MESSAGES,
  MAX_REQUEST_TEXT,
  type ModelCall,
  type ModelFailure,
  type ModelOutcome,
  readCapped,
  replyText,
  withinLimits,
} from "../src/modelProvider.ts";

const KEY = "sk-SECRETKEY-0123456789";
const ENDPOINT = "https://models.example.com/v1";

/**
 * A call with the key and a one-message conversation.
 */
function aCall(patch: Partial<ModelCall> = {}): ModelCall {
  return {
    endpoint: ENDPOINT,
    model: "model-1",
    key: KEY,
    messages: [{ role: "user", content: "hello" }],
    ...patch,
  };
}

/**
 * A reply in the shape the adapter reads.
 */
function replyOf(content: unknown, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ id: "x", usage: {}, ...extra, choices: [{ message: { content } }] });
}

/**
 * A stand-in for `fetch` answering `response`, and the requests it was given.
 */
function answering(response: () => Response | Promise<Response>) {
  const seen: { url: string; request: RequestInit }[] = [];
  const fetcher: Fetcher = (url, request) => {
    seen.push({ url, request });
    return Promise.resolve(response());
  };
  return { fetcher, seen };
}

/**
 * Throws when an outcome's words hold anything the person or a provider wrote.
 */
function expectNoLeak(outcome: ModelOutcome): void {
  if (outcome.ok) return;
  for (const secret of [KEY, "SECRETKEY", "models.example.com", "evil", "<script>"]) {
    assertFalse(outcome.reason.includes(secret), outcome.reason);
  }
  assertFalse(/Error|\[object|undefined|TypeError/.test(outcome.reason), outcome.reason);
}

Deno.test("adapter: posts the conversation, the key only in the header", async () => {
  const { fetcher, seen } = answering(() => new Response(replyOf("Hi there")));
  const outcome = await chatCompletionsProvider.complete(aCall(), fetcher);
  assertEquals(outcome, { ok: true, text: "Hi there" });
  const request = seen[0];
  assert(request !== undefined);
  assertEquals(request.url, `${ENDPOINT}/chat/completions`);
  assertEquals(request.request.method, "POST");
  assertEquals(request.request.redirect, "manual", "a redirect would carry the key elsewhere");
  const headers = new Headers(request.request.headers);
  assertEquals(headers.get("authorization"), `Bearer ${KEY}`);
  assertFalse(String(request.request.body).includes("SECRETKEY"), "not in the body");
  assertFalse(request.url.includes("SECRETKEY"), "not in the address");
  assertEquals(JSON.parse(String(request.request.body)).model, "model-1");
});

Deno.test("adapter: a model with no key sends no authorization header", async () => {
  const { fetcher, seen } = answering(() => new Response(replyOf("ok")));
  await chatCompletionsProvider.complete(
    aCall({ endpoint: "http://127.0.0.1:11434/v1/", key: null }),
    fetcher,
  );
  assertEquals(seen[0]?.url, "http://127.0.0.1:11434/v1/chat/completions");
  assertEquals(new Headers(seen[0]?.request.headers).get("authorization"), null);
});

Deno.test("adapter: a call it will not make never reaches the network", async () => {
  const { fetcher, seen } = answering(() => new Response(replyOf("ok")));
  const calls = [
    aCall({ endpoint: "http://models.example.com/v1" }),
    aCall({ endpoint: "https://user:pass@models.example.com/v1" }),
    aCall({ endpoint: "file:///etc/passwd" }),
    aCall({ endpoint: "" }),
    aCall({ messages: [] }),
    aCall({
      messages: Array.from(
        { length: MAX_REQUEST_MESSAGES + 1 },
        () => ({ role: "user" as const, content: "x" }),
      ),
    }),
    aCall({ messages: [{ role: "user", content: "x".repeat(MAX_REQUEST_TEXT + 1) }] }),
  ];
  for (const call of calls) {
    const outcome = await chatCompletionsProvider.complete(call, fetcher);
    assertEquals(outcome, { ok: false, reason: "The request was not valid." });
  }
  assertEquals(seen.length, 0);
});

Deno.test("adapter: statuses become fixed sentences, and the provider's own words are dropped", async () => {
  const body = JSON.stringify({
    error: { message: `bad key ${KEY} at models.example.com <script>` },
  });
  const expected: Record<number, ModelFailure> = {
    400: "The request was not valid.",
    401: "The provider refused the key.",
    403: "The provider refused the key.",
    404: "The request was not valid.",
    429: "The provider is limiting requests. Try again soon.",
    500: "The provider reported an error.",
    503: "The provider reported an error.",
    302: "The provider reported an error.",
  };
  for (const [status, reason] of Object.entries(expected)) {
    const { fetcher } = answering(() => new Response(body, { status: Number(status) }));
    const outcome = await chatCompletionsProvider.complete(aCall(), fetcher);
    assertEquals(outcome, { ok: false, reason }, status);
    expectNoLeak(outcome);
  }
});

Deno.test("adapter: a network failure or a timeout is one sentence with no address in it", async () => {
  const refused: Fetcher = () =>
    Promise.reject(new TypeError(`connect failed to ${ENDPOINT} with ${KEY}`));
  const outcome = await chatCompletionsProvider.complete(aCall(), refused);
  assertEquals(outcome, { ok: false, reason: "The provider could not be reached." });
  const slow: Fetcher = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
  assertEquals(await chatCompletionsProvider.complete(aCall(), slow), {
    ok: false,
    reason: "The provider took too long to answer.",
  });
  const odd: Fetcher = () => Promise.reject("a string, not an error");
  expectNoLeak(await chatCompletionsProvider.complete(aCall(), odd));
});

Deno.test("adapter: a reply that is not the shape, or is hostile, is unreadable, never a throw", async () => {
  const unreadable: ModelOutcome = {
    ok: false,
    reason: "The provider answered with something Notorious could not read.",
  };
  // Each body is wrong in its own way: not JSON, the wrong shape, a wrong type, or too large.
  const bodies = [
    "",
    "not json",
    "null",
    "[]",
    "{}",
    '{"choices": []}',
    '{"choices": [null]}',
    '{"choices": [{}]}',
    '{"choices": [{"message": null}]}',
    '{"choices": [{"message": {"content": null}}]}',
    '{"choices": [{"message": {"content": 5}}]}',
    '{"choices": "x"}',
    '{"__proto__": {"polluted": true}}',
    `{"choices": [{"message": {"content": ${
      JSON.stringify("x".repeat(4 * MAX_REPLY_TEXT + 1))
    }}}]}`,
    "[".repeat(10_000),
    "\u0000",
  ];
  await expectPrototypeUntouched(async () => {
    for (const body of bodies) {
      const { fetcher } = answering(() => new Response(body));
      const outcome = await chatCompletionsProvider.complete(aCall(), fetcher);
      assertEquals(outcome, unreadable, body.slice(0, 40));
    }
  });
});

Deno.test("adapter: reply text is cleaned and cut, and markup stays text", () => {
  const cleaned = replyText(replyOf("a‮b​c <script>alert(1)</script>"));
  assertEquals(cleaned, { ok: true, text: "abc <script>alert(1)</script>" });
  const cut = replyText(replyOf("y".repeat(3 * MAX_REPLY_TEXT)));
  assert(cut.ok && cut.text.length === MAX_REPLY_TEXT);
  assertEquals(replyText(replyOf("first", { other: 1 })), { ok: true, text: "first" });
  for (const edge of TEXT_EDGES) {
    const outcome = replyText(replyOf(edge));
    assert(outcome.ok || outcome.reason.length > 0);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(replyText(replyOf(word)), { ok: true, text: word });
  }
});

Deno.test("adapter: an answer past the size cap is refused whether it says so or not", async () => {
  const tooLarge: ModelOutcome = { ok: false, reason: "The provider's answer was too large." };
  const declared = answering(() =>
    new Response(replyOf("x"), { headers: { "content-length": String(MAX_REPLY_BYTES + 1) } })
  );
  assertEquals(await chatCompletionsProvider.complete(aCall(), declared.fetcher), tooLarge);
  // No declared length: the body is stopped as it streams.
  const streamed = answering(() =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(MAX_REPLY_BYTES / 4).fill(120));
        },
      }),
    )
  );
  assertEquals(await chatCompletionsProvider.complete(aCall(), streamed.fetcher), tooLarge);
});

Deno.test("readCapped: reads up to the cap and no further", async () => {
  assertEquals(await readCapped(new Response("hello"), 5), "hello");
  assertEquals(await readCapped(new Response("hello!"), 5), null);
  assertEquals(await readCapped(new Response(null), 5), "");
  assertEquals(await readCapped(new Response(""), 0), "");
});

Deno.test("callAddress and withinLimits: the edges", () => {
  assertEquals(
    callAddress("https://a.example.com", false),
    "https://a.example.com/chat/completions",
  );
  assertEquals(
    callAddress("https://a.example.com///", false),
    "https://a.example.com/chat/completions",
  );
  assertEquals(callAddress("http://a.example.com", true), null);
  assertEquals(callAddress("https://a.example.com/" + "x".repeat(2_100), false), null);
  assert(withinLimits([{ role: "user", content: "" }]));
  assertFalse(withinLimits([]));
  assert(withinLimits([{ role: "user", content: "x".repeat(MAX_REQUEST_TEXT) }]));
  assertFalse(withinLimits([{ role: "user", content: "x".repeat(MAX_REQUEST_TEXT + 1) }]));
});
