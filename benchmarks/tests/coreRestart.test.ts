/**
 * @module
 * The restart measurement on the real core worker (#1355): it breaks a core, waits for its board
 * to answer again and answers a time. No time is held to a limit here: the tests share the
 * machine with every other test file, and the budget is held by `deno task benchmark:core`,
 * which runs alone.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
import { MAX_RESTARTS, measureRestarts, RESTARTS } from "../coreRestart.ts";

Deno.test("core restart benchmark: one restart is measured as a time since the failure", async () => {
  const samples = await measureRestarts(1);
  assertEquals(samples.length, 1);
  const [took] = samples;
  assert(took !== undefined && Number.isFinite(took) && took > 0, `measured ${took}`);
});

Deno.test("core restart benchmark: no restarts asked for measures none, and the default is three", async () => {
  assertEquals(await measureRestarts(0), []);
  assertEquals(RESTARTS, 3);
});

Deno.test("core restart benchmark: a count that is not a whole number in range is refused", async () => {
  for (const times of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_RESTARTS + 1, 1e9]) {
    await assertRejects(() => measureRestarts(times), ArgumentOutOfRangeError, "whole number");
  }
});
