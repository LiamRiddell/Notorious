/**
 * @module
 * Tests of the changes since a point benchmark: the slower board is the one held to the budget,
 * and a small run reads the boards it made through a real vault and a real history worker.
 */
import { assert, assertEquals } from "@std/assert";
import { allowSlowThreadStart } from "@notorious/core/testing";
import { checkBudget, run, type SinceResult } from "../changedSince.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

// The test suite runs files in parallel, so a worker may wait for a processor before it starts.
allowSlowThreadStart();

const ONE = { fastestMs: 1, middleMs: 1, p95Ms: 1 };

const result = (changes: "mixed" | "moves", p95Ms: number): SinceResult => ({
  changes,
  blocks: 10_000,
  edits: 10_000,
  rows: 1,
  readings: 1,
  read: ONE,
  start: ONE,
  list: ONE,
  total: { ...ONE, p95Ms },
});

Deno.test("bench changed since: the slower board is held to the budget, whichever it is", () => {
  const file = budgetsFile([{ id: "history.since.10k-blocks", limit: 500 }]);
  const miss = ["history.since.10k-blocks: 500.1 ms against 500 ms"];
  assertEquals(checkBudget(file, [result("mixed", 500), result("moves", 499)]), []);
  assertEquals(checkBudget(file, [result("mixed", 500.1), result("moves", 1)]), miss);
  assertEquals(checkBudget(file, [result("mixed", 1), result("moves", 500.1)]), miss);
});

Deno.test("bench changed since: nothing measured, or no budget, is a miss and never a pass", () => {
  const file = budgetsFile([{ id: "history.since.10k-blocks", limit: 500 }]);
  assertEquals(checkBudget(file, []), ["no first page was measured"]);
  assertEquals(checkBudget(file, [result("mixed", Number.NaN)]), ["no first page was measured"]);
  assertEquals(checkBudget({}, [result("mixed", 1)]).length, 1);
});

Deno.test("bench changed since: a small run lists every change of both boards", async () => {
  // The time is held to its budget by `deno task benchmark:changed-since`, not here.
  const [mixed, moves] = await run(20, 20, 1);
  assertEquals(moves?.rows, 20);
  assert(mixed !== undefined && mixed.rows > 0);
  for (const each of [mixed, moves]) {
    assertEquals(each?.readings, 1);
    for (const part of [each?.read, each?.start, each?.list, each?.total]) {
      assert(part !== undefined && part.fastestMs > 0);
      assertEquals(part, { ...part, middleMs: part.fastestMs, p95Ms: part.fastestMs });
    }
  }
});

Deno.test("bench changed since: the real budgets file holds the budget this checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), [result("mixed", 0.1)]), []);
});
