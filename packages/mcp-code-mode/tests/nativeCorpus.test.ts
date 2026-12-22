/**
 * @module
 * A generated corpus against native work the CPU interrupt cannot stop (G1 of the re-check of the
 * Code Mode security review, ADR-0479). Instead of one script for each method somebody thought of,
 * every function of the intrinsics the allowlist leaves a script is called, inside one isolate, on receivers and
 * arguments built to make a native loop run long: an array-like of length 2^53 - 1, a sparse array of
 * four billion holes, a string of millions of characters, a needle that changes between reads, and a
 * regular expression whose `source` is redefined. A call may end in any error, which the script
 * catches; what it may not do is run on: the whole run must end by itself, never at its wall time.
 * A method the guards miss stops the next run of this test, with the last name it printed.
 */
import { assertPreludeLoads } from "./preludeLoads.ts";
import { assert, assertEquals } from "@std/assert";
import { forgetRunaways } from "@notorious/protocol/workerLife";
import { type BindingAnswer, DEFAULT_LIMITS, IsolateLoader } from "../module.ts";
import { ALLOWED_MEMBERS } from "../src/isolate/allowlist.ts";
import { codeModeRunaways } from "../src/runawayLedger.ts";

/**
 * The run's limits: the script's own loop is polled, so its CPU time is the budget for all the
 * calls; a call that cannot be stopped runs to the wall time, which fails the test.
 */
const LIMITS = { ...DEFAULT_LIMITS, cpuMs: 60_000, wallMs: 150_000, calls: 100 };

const ANSWERING = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: { seq: null } });

/**
 * The intrinsics whose functions each test calls: every path the allowlist lists, and the global
 * object's own functions. Nothing else is in the isolate, which `allowlist.test.ts` proves.
 */
const TARGETS: readonly string[] = [...Object.keys(ALLOWED_MEMBERS), "globalThis"];

/**
 * The script that calls every function of the intrinsic at `path` on the hostile receivers and
 * arguments.
 */
function corpusFor(path: string): string {
  // The script builds the hostile values, then walks every function of the target on each.
  return `
const big = "a".repeat(3e6);
const needleChanging = (() => { let reads = 0; return { toString() { return reads++ === 0 ? "x" : "a".repeat(1e6) + "b"; } }; })();
const redefined = (() => { const re = new RegExp("a".repeat(1e6) + "b"); Object.defineProperty(re, "source", { value: "x" }); return re; })();
const receivers = [{ length: 2 ** 53 - 1 }, Array(4e9), big, [1, 2, 3], new Map(), new Set(), 1e308, null, undefined];
const argumentLists = [
  [], [big], [big, big], [{ length: 2 ** 53 - 1 }], [Array(4e9)], [needleChanging], [redefined],
  [() => 0], [() => 0, { length: 2 ** 53 - 1 }], [0, 2 ** 53 - 1], [2 ** 31, 2 ** 31], [Array(4e9), Array(4e9)],
];
let target = globalThis;
for (const part of ${
    JSON.stringify(path)
  }.split(".")) target = target === globalThis && part === "globalThis" ? globalThis : target[part];
let calls = 0;
for (const name of Object.getOwnPropertyNames(target)) {
  if (name === "constructor" || name === "globalThis") continue;
  let method;
  try { method = target[name]; } catch (error) { continue; }
  if (typeof method !== "function") continue;
  for (const receiver of receivers) {
    for (const args of argumentLists) {
      calls += 1;
      try { method.apply(receiver, args); } catch (error) { /* any refusal is an answer */ }
    }
  }
}
return calls;`;
}

Deno.test("native work: the prelude loads and still refuses, before any fuzz runs", async () => {
  await assertPreludeLoads();
});

for (const path of TARGETS) {
  Deno.test({
    name:
      `native corpus: every function of ${path} on hostile receivers and arguments ends by itself`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      forgetRunaways();
      const loader = new IsolateLoader({ spare: false });
      try {
        const result = await loader.run(corpusFor(path), ANSWERING, { limits: LIMITS });
        const code = result.error?.code;
        // A prelude that does not even load is a SyntaxError, which must not pass for a refusal.
        assert(
          !(result.error?.message ?? "").startsWith("SyntaxError"),
          JSON.stringify(result.error),
        );
        // The run may end by its CPU or memory limit; it may not be held to its wall time.
        assert(
          code !== "codemode.wall-time" && code !== "codemode.isolate",
          JSON.stringify(result.error),
        );
        assertEquals(
          codeModeRunaways(),
          0,
          `a host was left running; last output: ${result.output.slice(-200)}`,
        );
      } finally {
        await loader.close();
      }
    },
  });
}
