/**
 * A run's output as MCP progress (ADR-0413 decision 15, #1775): which request tokens are read, how
 * many notifications a run may send and how long each line is. Hostile: a token that is not text or
 * a whole number, a token of prototype words or past its length, `_meta` that is not an object or
 * only inherited, a flood of lines, and a line of surrogate pairs cut at the limit.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  MAX_PROGRESS_LINE,
  MAX_PROGRESS_NOTIFICATIONS,
  MAX_PROGRESS_TOKEN,
  PROGRESS_NOTIFICATION,
  progressSinkFor,
  progressTokenOf,
} from "../module.ts";

/**
 * Params carrying `token` as the request's progress token.
 */
function withToken(token: unknown): Record<string, unknown> {
  return { name: "notorious_run", _meta: { progressToken: token } };
}

Deno.test("progress token: a text or a whole number the request itself holds is read", () => {
  assertEquals(progressTokenOf(withToken("run-1")), "run-1");
  assertEquals(progressTokenOf(withToken(7)), 7);
  assertEquals(progressTokenOf(withToken(0)), 0);
  assertEquals(progressTokenOf(withToken("x".repeat(MAX_PROGRESS_TOKEN))), "x".repeat(200));
});

Deno.test("progress token: anything else is no token", () => {
  for (
    const token of [
      "",
      "x".repeat(MAX_PROGRESS_TOKEN + 1),
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      2 ** 60,
      true,
      null,
      undefined,
      {},
      ["a"],
    ]
  ) {
    assertEquals(progressTokenOf(withToken(token)), null, String(token));
  }
  assertEquals(progressTokenOf({}), null);
  assertEquals(progressTokenOf({ _meta: "a" }), null);
  assertEquals(progressTokenOf({ _meta: ["a"] }), null);
  assertEquals(progressTokenOf({ _meta: null }), null);
});

Deno.test("progress token: hostile: a token inherited from a prototype, and prototype words as the token, are not read as one", async () => {
  await expectPrototypeUntouched(() => {
    const inheritedMeta = Object.create({ progressToken: "borrowed" });
    assertEquals(progressTokenOf({ _meta: inheritedMeta }), null);
    const inheritedParams = Object.create({ _meta: { progressToken: "borrowed" } });
    assertEquals(progressTokenOf(inheritedParams), null);
    for (const word of PROTOTYPE_WORDS.filter((each) => each !== "")) {
      // A word is only text: read as itself when it fits.
      const read = progressTokenOf(withToken(word));
      assertEquals(read, word.length <= MAX_PROGRESS_TOKEN ? word : null);
    }
  });
});

Deno.test("progress sink: a notification a line, numbered from 1, carrying the client's token", () => {
  const sent: Record<string, unknown>[] = [];
  const sink = progressSinkFor(withToken("t"), (message) => sent.push({ ...message }));
  assert(sink !== null);
  sink("first");
  sink("second");
  assertEquals(sent, [
    {
      jsonrpc: "2.0",
      method: PROGRESS_NOTIFICATION,
      params: { progressToken: "t", progress: 1, message: "first" },
    },
    {
      jsonrpc: "2.0",
      method: PROGRESS_NOTIFICATION,
      params: { progressToken: "t", progress: 2, message: "second" },
    },
  ]);
});

Deno.test("progress sink: no token, or nowhere to notify, is no sink", () => {
  assertEquals(progressSinkFor({ name: "notorious_run" }, () => {}), null);
  assertEquals(progressSinkFor(withToken("t"), undefined), null);
  assertEquals(progressSinkFor(withToken({}), () => {}), null);
});

Deno.test("progress sink: a run sends at most the cap, and each line is cut to its limit", () => {
  let count = 0;
  const lengths: number[] = [];
  const sink = progressSinkFor(withToken(1), (message) => {
    count += 1;
    const params = message["params"];
    assert(typeof params === "object" && params !== null);
    const text = Reflect.get(params, "message");
    assert(typeof text === "string");
    lengths.push(text.length);
  });
  assert(sink !== null);
  for (let line = 0; line < MAX_PROGRESS_NOTIFICATIONS + 50; line += 1) {
    sink("y".repeat(MAX_PROGRESS_LINE * 3));
  }
  assertEquals(count, MAX_PROGRESS_NOTIFICATIONS);
  assert(lengths.every((length) => length <= MAX_PROGRESS_LINE));
  // A second run has a sink of its own, with its own count.
  const other: number[] = [];
  const again = progressSinkFor(withToken(2), () => other.push(1));
  assert(again !== null);
  again("one");
  assertEquals(other.length, 1);
});

Deno.test("progress sink: a line cut inside a surrogate pair never leaves half of one", () => {
  let text = "";
  const sink = progressSinkFor(withToken("t"), (message) => {
    const params = message["params"];
    assert(typeof params === "object" && params !== null);
    const sent = Reflect.get(params, "message");
    assert(typeof sent === "string");
    text = sent;
  });
  assert(sink !== null);
  // Every character is two units, so the limit falls between the halves of a pair.
  sink("\u{1F600}".repeat(MAX_PROGRESS_LINE));
  assert(text.isWellFormed());
  assert(text.length <= MAX_PROGRESS_LINE);
});
