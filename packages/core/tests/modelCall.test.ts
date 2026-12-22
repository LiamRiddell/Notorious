/**
 * @module
 * One call as the model worker runs it (#107, ADR-0213), and the source the core uses when it
 * has no host: the worker answers only its own message, reads the call before using it, and its
 * answers and refusals never hold the key or the address. An outcome the host sends back is read
 * like any input: a reason outside the fixed list reads as the provider being unreachable.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import { handleModelMessage, MODEL_COMPLETE, type ModelReply } from "../src/modelCall.ts";
import { MODEL_FAILURES, type ModelProvider } from "../src/modelProvider.ts";
import { NO_MODEL_SOURCE, readOutcome } from "../src/modelSourcePort.ts";

const KEY = "sk-SECRETKEY-0123456789";
const ENDPOINT = "https://models.example.com/v1";

/**
 * A well-formed message to the worker.
 */
function aMessage(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "model.complete",
    id: 3,
    endpoint: ENDPOINT,
    model: "gpt",
    key: KEY,
    messages: [{ role: "user", content: "hello" }],
    ...patch,
  };
}

/**
 * Runs a message and answers what the worker posted, once it has.
 */
async function posted(
  data: unknown,
  fetcher: typeof fetch = () => Promise.reject(new Error(`no ${KEY}`)),
  provider?: ModelProvider,
): Promise<{ own: boolean; replies: ModelReply[] }> {
  const replies: ModelReply[] = [];
  const own = handleModelMessage(data, (reply) => replies.push(reply), fetcher, provider);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { own, replies };
}

/**
 * A fetch that answers one chat completion.
 */
function answering(content: string): typeof fetch {
  return () =>
    Promise.resolve(Response.json({ choices: [{ message: { content } }] }, { status: 200 }));
}

Deno.test("model call: the worker makes the call and posts the adapter's outcome", async () => {
  const { own, replies } = await posted(aMessage(), answering("Hi there"));
  assert(own);
  assertEquals(replies, [{
    type: "model.completed",
    id: 3,
    outcome: { ok: true, text: "Hi there" },
  }]);
});

Deno.test("model call: a failing provider posts a fixed reason with no key and no address", async () => {
  const { replies } = await posted(aMessage());
  assertEquals(replies.length, 1);
  assertEquals(replies[0], {
    type: "model.completed",
    id: 3,
    outcome: { ok: false, reason: "The provider could not be reached." },
  });
  assertFalse(JSON.stringify(replies).includes(KEY));
  assertFalse(JSON.stringify(replies).includes("example.com"));
});

Deno.test("model call: an adapter that throws is replaced by a fixed sentence", async () => {
  const exploding: ModelProvider = {
    kinds: ["hosted"],
    complete: () => Promise.reject(new Error(`boom ${KEY} ${ENDPOINT}`)),
  };
  const { replies } = await posted(aMessage(), fetch, exploding);
  assertEquals(replies.length, 1);
  assertEquals(replies[0]?.type, "error");
  assertFalse(JSON.stringify(replies).includes(KEY));
  assertFalse(JSON.stringify(replies).includes("example.com"));
});

Deno.test("model call: the worker answers only its own message", async () => {
  for (const other of [null, 7, "model.complete", [], {}, { type: "rates.fetch", id: 1 }]) {
    const { own, replies } = await posted(other);
    assertFalse(own, JSON.stringify(other));
    assertEquals(replies, []);
  }
});

Deno.test("model call: a malformed call is refused by field name, never with its value", async () => {
  const bad: Record<string, unknown>[] = [
    { id: -1 },
    { id: 1.5 },
    { endpoint: "" },
    { endpoint: "x".repeat(5_000) },
    { model: "" },
    { key: "" },
    { key: 5 },
    { messages: "hi" },
    { messages: [] },
    { messages: [{ role: "tool", content: "x" }] },
    { messages: [{ role: "user", content: 4 }] },
    { messages: Array.from({ length: 500 }, () => ({ role: "user", content: "x" })) },
    { extra: KEY },
  ];
  for (const patch of bad) {
    const { own, replies } = await posted(aMessage({ ...patch, secret: KEY }), answering("x"));
    assert(own);
    // An empty message list is a valid message the adapter refuses; the rest fail the schema.
    const text = JSON.stringify(replies);
    assertFalse(text.includes(KEY), JSON.stringify(patch));
    assertEquals(replies.length, 1, JSON.stringify(patch));
  }
});

Deno.test("model call: a provider that never gets a bad endpoint, plain http included", async () => {
  let fetched = 0;
  const counting: typeof fetch = () => (fetched++, Promise.resolve(new Response("{}")));
  for (
    const endpoint of ["http://models.example.com/v1", "ftp://x.example/", "https://u:p@x.example/"]
  ) {
    const { replies } = await posted(aMessage({ endpoint }), counting);
    assertEquals(replies[0]?.type, "model.completed");
    if (replies[0]?.type === "model.completed") {
      assertEquals(replies[0].outcome, { ok: false, reason: "The request was not valid." });
    }
  }
  assertEquals(fetched, 0);
});

Deno.test("model call: the call schema is closed to everything but its fields", () => {
  assert(check(MODEL_COMPLETE, aMessage()).ok);
  for (const word of PROTOTYPE_WORDS) {
    const result = check(MODEL_COMPLETE, aMessage({ [word]: 1 }));
    assertFalse(result.ok, word);
  }
});

Deno.test("model call: an outcome from the host is read, and a made-up reason is not passed on", async () => {
  for (const reason of MODEL_FAILURES) {
    assertEquals(readOutcome({ ok: false, reason }), { ok: false, reason });
  }
  const unreachable = { ok: false, reason: "The provider could not be reached." } as const;
  for (
    const odd of [null, undefined, 3, "x", [], {}, { ok: false }, { ok: false, reason: 5 }, {
      ok: true,
    }, { ok: true, text: 5 }]
  ) {
    assertEquals(readOutcome(odd), unreachable, JSON.stringify(odd));
  }
  assertEquals(readOutcome({ ok: false, reason: `Try ${KEY}` }), unreachable);
  assertEquals(readOutcome({ ok: true, text: "a‮b\r\nc" }), { ok: true, text: "ab\nc" });
  assertEquals(readOutcome({ ok: true, text: "x".repeat(300_000) }).ok, true);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(readOutcome({ ok: false, reason: word }), unreachable);
      assertEquals(readOutcome(JSON.parse(`{"ok":false,"${word}":1}`)), unreachable);
    }
    for (const edge of TEXT_EDGES) readOutcome({ ok: true, text: edge });
  });
});

Deno.test("model call: a core with no host to ask refuses every call by name", async () => {
  assertFalse(NO_MODEL_SOURCE.available);
  const outcome = await NO_MODEL_SOURCE.complete({
    endpoint: ENDPOINT,
    model: "gpt",
    key: KEY,
    messages: [],
  });
  assertEquals(outcome, { ok: false, reason: "The provider could not be reached." });
});
