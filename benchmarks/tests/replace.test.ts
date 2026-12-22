import { assert, assertEquals } from "@std/assert";
import { checkBudget, measureReplace, type ReplaceResult } from "../replace.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (scanP95Ms: number, replaceP95Ms: number, failed = 0): ReplaceResult => ({
  blocks: 10_000,
  rounds: 10,
  scanP50Ms: 1,
  scanP95Ms,
  replaceP50Ms: 1,
  replaceP95Ms,
  changed: 2_000,
  failed,
});

const BUDGETS = budgetsFile([
  { id: "board.replace.scan.10k-blocks", limit: 200 },
  { id: "board.replace.all.10k-blocks", limit: 600 },
]);

Deno.test("bench replace: the scan and the replace are each held to their budget", () => {
  assertEquals(checkBudget(BUDGETS, result(200, 600)), []);
  assertEquals(checkBudget(BUDGETS, result(200.1, 600)), [
    "board.replace.scan.10k-blocks: 200.1 ms against 200 ms",
  ]);
  assertEquals(checkBudget(BUDGETS, result(1, 600.1)), [
    "board.replace.all.10k-blocks: 600.1 ms against 600 ms",
  ]);
  assertEquals(checkBudget(BUDGETS, result(Number.NaN, 1)), ["no scan was measured"]);
  assertEquals(checkBudget(BUDGETS, result(1, Number.NaN)), ["no replace was measured"]);
  assertEquals(checkBudget(BUDGETS, result(1, 1, 3)), [
    "board.replace.all.10k-blocks: 3 rounds did not scan or replace as asked",
  ]);
  assertEquals(checkBudget({}, result(1, 1)).length, 2);
});

Deno.test("bench replace: a small run scans for nothing, replaces what is there and puts it back", () => {
  const measured = measureReplace(2, 400);
  // The times are held to their budgets by `deno task benchmark:replace`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  assertEquals(measured.scans.length, 2);
  assertEquals(measured.replaces.length, 2);
  assert(measured.changed > 0, "some blocks hold the words");
  assertEquals(measured.failed, 0);
});

Deno.test("bench replace: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 0.1)), []);
});
