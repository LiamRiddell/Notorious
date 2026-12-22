/**
 * @module
 * The split of a describe's time (#1532, ADR-0501): the percentiles over the boards, the imports
 * added up for each describe, the average number of boards, and a run that read none. Hostile:
 * timings that are not numbers.
 */
import { assert, assertEquals } from "@std/assert";
import type { DescribeTiming } from "../../packages/core/src/pageSearch.ts";
import { describeSplitOf, NO_DESCRIBE_SPLIT } from "../describeSplit.ts";

/**
 * One board's timing with the figures given.
 */
function timing(importMs: number, historyMs = 1, transferMs = 2, bytes = 2048): DescribeTiming {
  return {
    historyMs,
    callMs: importMs + transferMs,
    importMs,
    readMs: 0,
    transferMs,
    stateBytes: bytes,
    cachedBlocks: bytes === 0 ? 3 : 0,
  };
}

Deno.test("describe split: the imports of a describe are added, and the percentiles are over the boards", () => {
  const describes = [
    [timing(10), timing(12), timing(14)],
    [timing(20), timing(22)],
  ];
  const split = describeSplitOf(describes);
  assertEquals(split.describeBoards, 2.5);
  assertEquals(split.describeImportP95Ms, 22);
  assertEquals(split.describeImportSumP95Ms, 42);
  assertEquals(split.describeHistoryP95Ms, 1);
  assertEquals(split.describeTransferP95Ms, 2);
  assertEquals(split.describeStateKbP95, 2);
});

Deno.test("describe split: nothing measured is not a number, never a zero", () => {
  const split = describeSplitOf([]);
  for (const value of Object.values(split)) assert(Number.isNaN(value));
  assertEquals(Object.keys(split), Object.keys(NO_DESCRIBE_SPLIT));
  assert(Object.isFrozen(NO_DESCRIBE_SPLIT));
  assertEquals(describeSplitOf([[]]).describeBoards, 0);
});

Deno.test("describe split: a timing that is not a number stays out of the order of the rest", () => {
  const split = describeSplitOf([[timing(5), timing(Number.NaN), timing(7)]]);
  assertEquals(typeof split.describeImportP95Ms, "number");
});

Deno.test("describe split: a describe whose boards needed no history is warm, the rest cold, and the share is of boards", () => {
  const describes = [
    [timing(10), timing(10)],
    [timing(0, 0, 3, 0), timing(0, 0, 3, 0)],
    [timing(0, 0, 3, 0), timing(10)],
  ];
  const split = describeSplitOf(describes, [100, 8, 60]);
  assertEquals(split.describeWarmP95Ms, 8);
  assertEquals(split.describeColdP95Ms, 100);
  assertEquals(split.describeCachedShare, 0.5);
  const none = describeSplitOf([[timing(10)]], [90]);
  assert(Number.isNaN(none.describeWarmP95Ms));
  assertEquals(none.describeColdP95Ms, 90);
});
