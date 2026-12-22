/**
 * @module
 * The first thing the native-work fuzz runs prove: the prelude loads and still refuses. A prelude
 * that failed to load (a duplicate name, a stack overflow in a guard) makes every fuzz script end
 * in a script error, which the fuzz would take for a refusal, so each fuzz file calls this first and
 * stops at once when it fails.
 */
import { assertEquals } from "@std/assert";
import { type BindingAnswer, DEFAULT_LIMITS, IsolateLoader } from "../module.ts";

const ANSWERING = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: { seq: null } });

/**
 * Runs two tiny scripts: one that returns a value, and one that makes a call the guards refuse. The
 * first must return, the second must be answered with the guard's RangeError by name.
 */
export async function assertPreludeLoads(): Promise<void> {
  const loader = new IsolateLoader({ spare: false });
  try {
    const limits = { ...DEFAULT_LIMITS, wallMs: 20_000 };
    const plain = await loader.run("return [1, 2, 3].map((n) => n * 2).join(',');", ANSWERING, {
      limits,
    });
    assertEquals([plain.error, plain.returned], [undefined, "2,4,6"]);
    const refused = await loader.run(
      `try { "a".repeat(3e6).indexOf("a".repeat(1e6) + "b"); return "searched"; } catch (error) { return error.name; }`,
      ANSWERING,
      { limits },
    );
    assertEquals([refused.error, refused.returned], [undefined, "RangeError"]);
  } finally {
    await loader.close();
  }
}
