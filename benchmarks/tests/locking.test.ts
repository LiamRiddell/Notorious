import { assert, assertEquals } from "@std/assert";
import { checkBudget, type LockingResult, run } from "../locking.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (unlockAllP95Ms: number, failed = 0): LockingResult => ({
  blocks: 10_000,
  rounds: 30,
  unlockAllP50Ms: 1,
  unlockAllP95Ms,
  failed,
});

Deno.test("bench locking: the unlock time is held to its budget, and a failed unlock fails", () => {
  const file = budgetsFile([{ id: "board.unlock-all.10k-blocks", limit: 50 }]);
  assertEquals(checkBudget(file, result(50)), []);
  assertEquals(checkBudget(file, result(50.1)), [
    "board.unlock-all.10k-blocks: 50.1 ms against 50 ms",
  ]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no unlock was measured"]);
  assertEquals(checkBudget(file, result(1, 2)), [
    "board.unlock-all.10k-blocks: 2 unlocks did not unlock the board",
  ]);
  assertEquals(checkBudget({}, result(1)).length, 1);
});

Deno.test("bench locking: a small run locks and unlocks every block each round", () => {
  const measured = run(2, 300);
  // The time is held to its budget by `deno task benchmark:locking`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.unlockAllP95Ms));
  assertEquals(measured.failed, 0);
});

Deno.test("bench locking: the real budgets file holds the budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1)), []);
});
