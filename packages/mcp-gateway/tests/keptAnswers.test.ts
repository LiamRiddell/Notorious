/**
 * @module
 * What a gateway keeps of an answer for a retry (security review F2): a run's answer of 200 KB is
 * kept as a few kilobytes, the first caller still has the whole, a retry is told what was left out,
 * and no key can make a thousand kept answers fill memory. Hostile: a key named `__proto__`, an
 * object nested past the depth, thousands of fields, a failed run kept as the failure.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { AnswerMemory, KeptPool } from "@notorious/protocol";
import { KEPT_ANSWER_BUDGET, keptResponse, keptResult, LEFT_OUT } from "../src/keptAnswers.ts";
import { RunKeyMemory } from "../src/runKeys.ts";
import type { ToolResult } from "../src/tools.ts";
import type { Response } from "../src/jsonRpc.ts";

/**
 * A run's answer as a worst case makes it: 64 KB of output twice and a 64 KB return value.
 */
function bigRun(): ToolResult {
  const output = "o".repeat(65_536);
  return {
    content: [{ type: "text", text: `${output}\nDone. Change 7.` }],
    structuredContent: {
      ok: true,
      output,
      returned: "r".repeat(65_536),
      change: { seq: 7 },
      calls: 3,
      created: Array.from({ length: 500 }, (_, index) => `block${index}`),
    },
  };
}

/**
 * The size of `value` written as JSON.
 */
const sizeOf = (value: unknown): number => JSON.stringify(value).length;

Deno.test("kept answers: a 200 KB run answer is kept within a few kilobytes, and says it was cut", () => {
  const whole = bigRun();
  const kept = keptResult(whole);
  assert(sizeOf(whole) > 190_000);
  assert(sizeOf(kept) < KEPT_ANSWER_BUDGET * 2, `${sizeOf(kept)} characters`);
  const structured = kept.structuredContent ?? {};
  assertEquals(structured["ok"], true);
  assertEquals(structured["change"], { seq: 7 });
  assertEquals(structured["calls"], 3);
  assert(String(structured["output"]).includes(LEFT_OUT));
  assert(JSON.stringify(structured["created"]).includes(LEFT_OUT));
});

Deno.test("kept answers: a small answer is kept as it is, and a failure stays a failure", () => {
  const small: ToolResult = {
    content: [{ type: "text", text: "Done. Change 1." }],
    structuredContent: { ok: true, change: { seq: 1 }, created: ["a"] },
  };
  assertEquals(keptResult(small), small);
  const failed: ToolResult = { ...small, isError: true };
  assertEquals(keptResult(failed).isError, true);
});

Deno.test("kept answers: pictures and files are left out, and a response is cut as a result is", () => {
  const withPicture: ToolResult = {
    ...bigRun(),
    images: [{ type: "image", data: "x".repeat(100_000), mimeType: "image/png" }],
  };
  assertFalse("images" in keptResult(withPicture));
  const response: Response = { jsonrpc: "2.0", id: 1, result: bigRun() };
  const kept = keptResponse(response);
  assert(sizeOf(kept) < KEPT_ANSWER_BUDGET * 2);
  const refusal: Response = { jsonrpc: "2.0", id: 1, error: { code: -32600, message: "no" } };
  assertEquals(keptResponse(refusal), refusal);
});

Deno.test("kept answers: hostile shapes are cut, and __proto__ is only data", () => {
  const deep: Record<string, unknown> = {};
  let at = deep;
  for (let level = 0; level < 100; level++) {
    const next: Record<string, unknown> = {};
    at["next"] = next;
    at = next;
  }
  const fields = Object.fromEntries(
    Array.from({ length: 5_000 }, (_, index) => [`f${index}`, "x"]),
  );
  const proto = JSON.parse('{"__proto__": {"polluted": true}, "a": 1}');
  const kept = keptResult({
    content: [{ type: "text", text: "x" }],
    structuredContent: { deep, fields, proto },
  });
  const structured = kept.structuredContent ?? {};
  assert(sizeOf(structured) < KEPT_ANSWER_BUDGET * 2);
  const keptProto = structured["proto"];
  assert(typeof keptProto === "object" && keptProto !== null);
  assertEquals(Object.getPrototypeOf(keptProto), Object.prototype);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("kept answers: a thousand kept runs hold a few megabytes, not hundreds", async () => {
  const memory = new AnswerMemory<Response>(1_000, keptResponse);
  for (let id = 0; id < 1_000; id++) {
    const response: Response = { jsonrpc: "2.0", id, result: bigRun() };
    assertEquals(await memory.answer(id, `run ${id}`, () => Promise.resolve(response)), response);
  }
  let held = 0;
  for (let id = 0; id < 1_000; id++) {
    held += sizeOf(
      await memory.answer(id, `run ${id}`, () => Promise.reject(new RangeError("never run"))),
    );
  }
  assert(held < 1_000 * KEPT_ANSWER_BUDGET * 2, `${held} characters kept`);
});

Deno.test("kept answers: the run key gives the first caller the whole answer and a retry the short one", async () => {
  const memory = new RunKeyMemory();
  const first = await memory.answer("k1", "script", () => Promise.resolve(bigRun()));
  assert(sizeOf(first) > 190_000);
  const retry = await memory.answer(
    "k1",
    "script",
    () => Promise.reject(new RangeError("never run")),
  );
  assert(sizeOf(retry) < KEPT_ANSWER_BUDGET * 2);
  assertEquals(retry.structuredContent?.["change"], { seq: 7 });
});

Deno.test("kept answers: one pool bounds what every session keeps, the oldest anywhere let go first (F2b)", async () => {
  const one = sizeOf(keptResult(bigRun()));
  const pool = new KeptPool(one * 5);
  const sessions = Array.from({ length: 4 }, () => new RunKeyMemory(Date.now, 1_000, pool));
  // Four sessions of three keys each: twelve answers, room for five.
  for (let key = 0; key < 3; key++) {
    for (const [index, memory] of sessions.entries()) {
      await memory.answer(`k${key}`, `script ${index}`, () => Promise.resolve(bigRun()));
    }
  }
  assert(pool.used <= one * 5 + 1_000, `${pool.used} characters held`);
  assert(pool.count <= 5);
  // The oldest answer, of the first session, was let go: its key runs again.
  let ran = false;
  await sessions[0]?.answer("k0", "script 0", () => {
    ran = true;
    return Promise.resolve(bigRun());
  });
  assert(ran);
  // The newest is still kept: the retry is given the first answer and runs nothing.
  const retry = await sessions[3]?.answer(
    "k2",
    "script 3",
    () => Promise.reject(new RangeError("never run")),
  );
  assertEquals(retry?.structuredContent?.["change"], { seq: 7 });
});

Deno.test("kept answers: the pool counts request ids too, gives back what is forgotten, and refuses nothing hostile in", async () => {
  const pool = new KeptPool(1_000_000);
  const memory = new AnswerMemory<Response>(1_000, keptResponse, pool);
  const response: Response = { jsonrpc: "2.0", id: 1, result: bigRun() };
  await memory.answer(1, "run 1", () => Promise.resolve(response));
  assert(pool.used > 0 && pool.count === 1);
  memory.forget(1);
  assertEquals(pool.used, 0);
  // An answer that throws is never counted; a limit that is not a number is the default.
  await memory.answer(2, "run 2", () => Promise.reject(new RangeError("failed"))).catch(() => {});
  assertEquals(pool.count, 0);
  for (const bad of [0, -1, Number.NaN, Infinity]) assertEquals(new KeptPool(bad).used, 0);
  // An answer larger than the whole pool is let go at once, and the first caller still has it.
  const tiny = new KeptPool(10);
  const small = new AnswerMemory<Response>(1_000, keptResponse, tiny);
  assertEquals(await small.answer(1, "run 1", () => Promise.resolve(response)), response);
  assertEquals(small.size, 0);
  assertEquals(tiny.used, 0);
  // Releasing twice, or after a drop, does nothing.
  const release = pool.admit(5, () => {});
  release();
  release();
  assertEquals(pool.used, 0);
});
