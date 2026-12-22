import { assert, assertEquals } from "@std/assert";
import { checkBudget, measure, type MigrationResult, run } from "../migrations.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (dataP95Ms: number, noopP95Ms: number): MigrationResult => ({
  blocks: 10_000,
  rounds: 9,
  dataP50Ms: 1,
  dataP95Ms,
  noopP95Ms,
});

Deno.test("bench migrations: both times are held to their budgets", () => {
  // The file sets the two limits; a run at the limit passes and one above it is named.
  const file = budgetsFile([
    { id: "board.migrate.10k-blocks", limit: 2500 },
    { id: "board.migrate.noop-chain.10k-blocks", limit: 5 },
  ]);
  assertEquals(checkBudget(file, result(2500, 5)), []);
  assertEquals(checkBudget(file, result(2500.1, 1)), [
    "board.migrate.10k-blocks: 2500.1 ms against 2500 ms",
  ]);
  assertEquals(checkBudget(file, result(1, Number.NaN)), ["no quiet chain was measured"]);
  assertEquals(checkBudget({}, result(1, 1)).length, 2);
});

Deno.test("bench migrations: a small run migrates every board and measures both chains", () => {
  const measured = run(2, 500);
  // Times are held to their budget by `deno task benchmark:migrations`, not here: the suite runs
  // files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.dataP95Ms) && Number.isFinite(measured.noopP95Ms));
  assertEquals(measure([], 3, 100).length, 3, "no step is a run that does nothing");
});

Deno.test("bench migrations: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 0.1)), []);
});
