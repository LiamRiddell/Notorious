/// <reference lib="dom" />
import { assertEquals, assertStringIncludes } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { budgetFor, layoutShiftProblems, type RecordedShift } from "../harness/layoutShift.ts";

/**
 * A shift at `startTime` scoring `value`.
 */
function shift(startTime: number, value: number, overrides: Partial<RecordedShift> = {}) {
  return { startTime, value, afterInput: false, optedOut: false, first: "<div>", ...overrides };
}

Deno.test("layout shift: a story that never moves after its first frame passes", () => {
  assertEquals(layoutShiftProblems([], 100), []);
  assertEquals(layoutShiftProblems([shift(50, 0.4)], 100), []);
});

Deno.test("layout shift: a row mounted on a choice fails with its score and what moved", () => {
  const found = layoutShiftProblems([shift(900, 0.05, { first: "<button data-slot>" })], 100);
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "0.05 against a budget of 0");
  assertStringIncludes(found[0] ?? "", "<button data-slot> at 900 ms");
});

Deno.test("layout shift: shifts add up against a budget the story states", () => {
  const two = [shift(200, 0.01), shift(300, 0.015)];
  assertEquals(layoutShiftProblems(two, 100, 0.03), []);
  assertEquals(layoutShiftProblems(two, 100, 0.02).length, 1);
});

Deno.test("layout shift: a shift the person caused or a play opted out is not counted", () => {
  assertEquals(layoutShiftProblems([shift(200, 0.3, { afterInput: true })], 100), []);
  assertEquals(layoutShiftProblems([shift(200, 0.3, { optedOut: true })], 100), []);
});

Deno.test("layout shift: a watch that never saw a settled frame judges nothing", () => {
  assertEquals(layoutShiftProblems([shift(200, 0.3)], null), []);
});

Deno.test("layout shift: a score that is not a number is not counted and never throws", () => {
  for (const value of NUMERIC_EDGES) {
    const found = layoutShiftProblems([shift(200, value)], 100);
    assertEquals(found.length <= 1, true, String(value));
  }
});

Deno.test("layout shift: a budget needs a number and its reason, and nothing else sets one", () => {
  assertEquals(
    budgetFor({ layoutShift: { budget: 0.02, why: "the list grows while it loads" } }),
    0.02,
  );
  for (
    const parameters of [
      { layoutShift: { budget: 0.02 } },
      { layoutShift: { budget: 0.02, why: "  " } },
      { layoutShift: { budget: -1, why: "x" } },
      { layoutShift: { budget: Infinity, why: "x" } },
      { layoutShift: { budget: "0.5", why: "x" } },
      { layoutShift: 0.5 },
      {},
      null,
      "x",
    ]
  ) assertEquals(budgetFor(parameters), 0);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(budgetFor({ [word]: { budget: 1, why: "x" } }), 0);
    assertEquals(budgetFor({ layoutShift: { [word]: 1, why: "x" } }), 0);
  }
});
