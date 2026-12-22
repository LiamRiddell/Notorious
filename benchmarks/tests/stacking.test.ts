import { assert, assertEquals } from "@std/assert";
import { checkBudget, measureRestack, run, type StackingResult } from "../stacking.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (arrangeP95Ms: number, restackP95Ms: number, reranks = 0): StackingResult => ({
  blocks: 10_000,
  rounds: 30,
  arrangeP50Ms: 1,
  arrangeP95Ms,
  restackP95Ms,
  reranks,
});

Deno.test("bench stacking: both times are held to their budgets, and a re-rank fails", () => {
  const file = budgetsFile([
    { id: "board.arrange.200-of-10k", limit: 16 },
    { id: "canvas.restack.10k-blocks", limit: 16 },
  ]);
  assertEquals(checkBudget(file, result(16, 16)), []);
  assertEquals(checkBudget(file, result(16.1, 1)), [
    "board.arrange.200-of-10k: 16.1 ms against 16 ms",
  ]);
  assertEquals(checkBudget(file, result(1, Number.NaN)), ["no key change was measured"]);
  assertEquals(checkBudget(file, result(1, 1, 1)), [
    "canvas.restack.10k-blocks: a key change ranked a whole layer afresh",
  ]);
  assertEquals(checkBudget({}, result(1, 1)).length, 2);
});

Deno.test("bench stacking: one key at a time ranks only that block", () => {
  const measured = measureRestack(20, 2_000);
  assertEquals(measured.times.length, 20);
  assertEquals(measured.reranks, 0);
});

Deno.test("bench stacking: a small run arranges and restacks", () => {
  const measured = run(3, 1_000);
  // Times are held to their budget by `deno task benchmark:stacking`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.arrangeP95Ms) && Number.isFinite(measured.restackP95Ms));
  assertEquals(measured.reranks, 0);
});

Deno.test("bench stacking: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 0.1)), []);
});
