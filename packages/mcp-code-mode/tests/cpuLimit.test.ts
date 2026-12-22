/**
 * @module
 * The CPU limit holds on every path (H1 of the Code Mode security review, ADR-0413): a script
 * that makes the host run its code outside a CPU slice (by replacing `Promise`, by a getter on
 * what it throws, by a `toJSON` or a `then` that never returns) ends `codemode.cpu-time` within
 * its CPU limit and a margin, never at its wall time. The review's proofs of concept 1 and 2 are
 * the first two cases. A script that ends well still settles its value and its errors as before.
 */
import { assert, assertEquals } from "@std/assert";
import { type BindingAnswer, DEFAULT_LIMITS, IsolateLoader, type RunLimits } from "../module.ts";

/**
 * A short CPU limit and a long wall time, so a run that ends at its wall time is told apart.
 */
const LIMITS: RunLimits = { ...DEFAULT_LIMITS, cpuMs: 300, wallMs: 6_000, calls: 100 };

/**
 * The longest a run stopped at its CPU time may take: well before its wall time, which is where
 * the bypass ended before (the isolate's start and its messages, on a busy machine, take the rest).
 */
const STOPPED_BY_MS = LIMITS.wallMs - 1_000;

/**
 * Bindings that answer at once.
 */
const ANSWERING = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: { seq: null } });

/**
 * Runs `source` in a fresh isolate, answering how it ended and how long it took.
 */
async function once(source: string) {
  const loader = new IsolateLoader({ spare: false });
  try {
    const started = performance.now();
    const result = await loader.run(source, ANSWERING, { limits: LIMITS });
    return { result, ms: performance.now() - started };
  } finally {
    await loader.close();
  }
}

/**
 * Script code the host used to run outside a CPU slice, which the script reaches as it ends: each
 * now runs under the slice and is stopped at the CPU time.
 */
const REACHED: Readonly<Record<string, string>> = {
  "poc 2: a getter on the thrown value's name": `throw { get name() { for (;;) {} } };`,
  "a getter on the thrown value's stack": `throw { get stack() { for (;;) {} } };`,
  "a getter on the thrown value's message": `throw { get message() { for (;;) {} } };`,
  "a return value whose toJSON never returns": `return { toJSON() { for (;;) {} } };`,
  "a thenable returned whose then never returns": `return { then() { for (;;) {} } };`,
};

for (const [name, source] of Object.entries(REACHED)) {
  Deno.test(`cpu limit: ${name} is stopped at its CPU time, not its wall time`, async () => {
    const { result, ms } = await once(source);
    assertEquals(result.error?.code, "codemode.cpu-time", JSON.stringify(result.error));
    assert(ms < STOPPED_BY_MS, `took ${Math.round(ms)} ms`);
  });
}

/**
 * What the host itself used to call and the script could replace: the prelude took each before
 * the script ran, so the replacement is never called and the run ends at once with its value.
 */
const REPLACED: Readonly<Record<string, string>> = {
  "poc 1: Promise replaced before the script returns":
    `globalThis.Promise = { resolve() { for (;;) {} } };
return 1;`,
  "Promise.prototype.then replaced": `Promise.prototype.then = function () { for (;;) {} };
return 1;`,
  "JSON.stringify replaced": `JSON.stringify = () => { for (;;) {} };
return 1;`,
  // Reflect is not offered to a script at all (the allowlist), so it cannot be replaced.
  "an array method the prelude's output uses replaced":
    `Array.prototype.map = () => { for (;;) {} };
return 1;`,
};

for (const [name, source] of Object.entries(REPLACED)) {
  Deno.test(`cpu limit: ${name} is never called, and the run ends with its value`, async () => {
    const { result, ms } = await once(source);
    assertEquals(result.returned, 1, JSON.stringify(result.error));
    assert(ms < STOPPED_BY_MS, `took ${Math.round(ms)} ms`);
  });
}

Deno.test("cpu limit: replacing what the prelude relies on changes nothing of how a script ends", async () => {
  const replaced = `globalThis.Promise = undefined; JSON.stringify = () => "forged";
Promise_ = 0;`;
  const kept = await once(`${replaced}\nreturn { a: [1, 2] };`);
  assertEquals(kept.result.returned, { a: [1, 2] }, JSON.stringify(kept.result.error));
  const thrown = await once(`${replaced}\nthrow new RangeError("out of range");`);
  assertEquals(thrown.result.error?.code, "codemode.script");
  assert(
    thrown.result.error?.message.includes("RangeError: out of range"),
    thrown.result.error?.message,
  );
  // A forged end from the global is gone: the prelude's own end functions are not reachable.
  const reach = await once(
    `return [typeof __done, typeof __fail, typeof __settle, typeof __call];`,
  );
  assertEquals(reach.result.returned, ["undefined", "undefined", "undefined", "undefined"]);
});
