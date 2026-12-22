/**
 * @module
 * Tests of the hosted runner setting (ADR-0658): only `NOTORIOUS_HOSTED_RUNNER=1` turns timing
 * checks into reports, and the timing assertion of the test kit reports there without ever
 * changing a limit.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { HOSTED_RUNNER_VARIABLE, isHostedRunner, isHostedRunnerSetting } from "../hostedRunner.ts";

/**
 * Runs `body` with the variable set to `value` (or removed for undefined), then puts it back.
 */
function withSetting(value: string | undefined, body: () => void): void {
  const before = Deno.env.get(HOSTED_RUNNER_VARIABLE);
  try {
    if (value === undefined) Deno.env.delete(HOSTED_RUNNER_VARIABLE);
    else Deno.env.set(HOSTED_RUNNER_VARIABLE, value);
    body();
  } finally {
    if (before === undefined) Deno.env.delete(HOSTED_RUNNER_VARIABLE);
    else Deno.env.set(HOSTED_RUNNER_VARIABLE, before);
  }
}

Deno.test("hosted runner: unset is a developer machine, and exactly 1 is a hosted runner", () => {
  withSetting(undefined, () => assertEquals(isHostedRunner(), false));
  withSetting("1", () => assertEquals(isHostedRunner(), true));
  withSetting("", () => assertEquals(isHostedRunner(), false));
  assertEquals(HOSTED_RUNNER_VARIABLE, "NOTORIOUS_HOSTED_RUNNER");
});

Deno.test("hosted runner: hostile: no other value turns timing checks off", () => {
  const values = [
    "0",
    "true",
    "yes",
    " 1",
    "1 ",
    "01",
    "1\n",
    "\uFF11",
    "１",
    "1\u200B",
    ...TEXT_EDGES,
  ];
  for (const value of values) assertEquals(isHostedRunnerSetting(value), value === "1", value);
  for (const word of PROTOTYPE_WORDS) assertEquals(isHostedRunnerSetting(word), false, word);
  for (const value of VALUE_EDGES) assertEquals(isHostedRunnerSetting(value), false);
  assertEquals(isHostedRunnerSetting(1), false);
  assertEquals(isHostedRunnerSetting(undefined), false);
  assertEquals(isHostedRunnerSetting(null), false);
});

Deno.test("hosted runner: GITHUB_ACTIONS alone does not turn a gate off", () => {
  const before = Deno.env.get("GITHUB_ACTIONS");
  try {
    Deno.env.set("GITHUB_ACTIONS", "true");
    withSetting(undefined, () => assertEquals(isHostedRunner(), false));
  } finally {
    if (before === undefined) Deno.env.delete("GITHUB_ACTIONS");
    else Deno.env.set("GITHUB_ACTIONS", before);
  }
});

Deno.test("assertFasterThan: a reading under its limit passes anywhere", () => {
  assertFasterThan(7.9, 8, "under", false);
  assertFasterThan(7.9, 8, "under", true);
  assertFasterThan(0, 8, "none", false);
});

Deno.test("assertFasterThan: over its limit fails on a developer machine, at the limit too", () => {
  assertThrows(() => assertFasterThan(8.56, 8, "a menu", false), Error, "8.56 ms against 8 ms");
  assertThrows(() => assertFasterThan(8, 8, "at the limit", false));
});

Deno.test("assertFasterThan: over its limit is reported and not failed on a hosted runner", () => {
  assertFasterThan(22.6, 16, "a keystroke", true);
  assertFasterThan(1032, 1000, "an open", true);
});

Deno.test("assertFasterThan: hostile: a reading that is not a number still fails on a hosted runner", () => {
  for (const reading of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertThrows(() => assertFasterThan(reading, 8, "nothing measured", true));
    assertThrows(() => assertFasterThan(reading, 8, "nothing measured", false));
  }
  assertThrows(() => assertFasterThan(Number.NaN, Number.NaN, "no limit", true));
});

Deno.test("assertFasterThan: with no flag given it reads the environment", () => {
  withSetting(undefined, () => assertThrows(() => assertFasterThan(9, 8, "gated")));
  withSetting("1", () => assertFasterThan(9, 8, "reported"));
});
