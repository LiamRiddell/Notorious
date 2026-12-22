/**
 * @module
 * A read only key that writes a change in a script is told it may only read (found in
 * use on 22 December 2026), not only that a property does not exist on its type.
 * Boundary: a key that may write, a type error that is not about an unknown property, a run that
 * did not fail the type check. Hostile: a message that already holds the words, many errors.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import type { RunErrorCode, RunResult, TransactedRun } from "@notorious/mcp-code-mode";
import { READ_ONLY_WORDS, withReadOnlyHint } from "../src/readOnlyTypeHint.ts";

/**
 * A run that failed with `code` and type errors `codes`.
 */
function failed(code: RunErrorCode, codes: readonly number[]): TransactedRun {
  const errors = codes.map((each, index) => ({
    line: index + 1,
    message: `error ${each}`,
    code: each,
  }));
  const result: RunResult = {
    ok: false,
    output: "",
    omitted: 0,
    calls: 0,
    startMs: 0,
    cpuMs: -1,
    wallMs: 1,
    error: { code, message: "the script does not type-check, so nothing ran", errors },
  };
  return { ok: false, change: null, result };
}

Deno.test("read only hint: an unknown property for a read only key says the key may only read", () => {
  const run = withReadOnlyHint(failed("codemode.types", [2339]), true);
  assertStringIncludes(run.result.error?.message ?? "", "Your key may only read");
  assertStringIncludes(run.result.error?.message ?? "", "the script does not type-check");
  assertStringIncludes(run.result.error?.message ?? "", READ_ONLY_WORDS);
});

Deno.test("read only hint: a key that may write, or another kind of error, is left as it is", () => {
  const unknown = failed("codemode.types", [2339]);
  assertEquals(withReadOnlyHint(unknown, false), unknown);
  const other = failed("codemode.types", [2322, 2554]);
  assertEquals(withReadOnlyHint(other, true), other);
  const refused = failed("codemode.script", [2339]);
  assertEquals(withReadOnlyHint(refused, true), refused);
});

Deno.test("read only hint: a run that did not fail is returned as it is", () => {
  const result: RunResult = {
    ok: true,
    output: "",
    omitted: 0,
    calls: 0,
    startMs: 0,
    cpuMs: 1,
    wallMs: 1,
  };
  const good: TransactedRun = { ok: true, change: null, result };
  assertEquals(withReadOnlyHint(good, true), good);
});

Deno.test("read only hint: hostile: many errors add the words once", () => {
  const run = withReadOnlyHint(failed("codemode.types", Array(10).fill(2339)), true);
  const message = run.result.error?.message ?? "";
  assertEquals(message.split(READ_ONLY_WORDS).length, 2);
});
