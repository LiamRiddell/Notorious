import { assert, assertEquals } from "@std/assert";
import { checkBudget, type DatasetResult, run } from "../datasets.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (firstEditP95Ms: number, viewColdP95Ms = 1, failed = 0): DatasetResult => ({
  rows: 10_000,
  cells: 1_000_000,
  snapshotMb: 20,
  firstEditP50Ms: 1,
  firstEditP95Ms,
  viewColdP50Ms: 1,
  viewColdP95Ms,
  viewWarmP95Ms: 1,
  failed,
});

Deno.test("bench datasets: the first edit and the view are held to their budgets", () => {
  const file = budgetsFile([
    { id: "content.first-edit.1m-cells", limit: 16 },
    { id: "dataset.view.filled.50-rows.cold", limit: 100 },
    { id: "dataset.view.filled.50-rows.warm", limit: 16.7 },
  ]);
  assertEquals(checkBudget(file, result(16)), []);
  assertEquals(checkBudget(file, result(17)), ["content.first-edit.1m-cells: 17 ms against 16 ms"]);
  assertEquals(checkBudget(file, result(1, 101)), [
    "dataset.view.filled.50-rows.cold: 101 ms against 100 ms",
  ]);
  assertEquals(checkBudget(file, result(1, 1, 1)), [
    "dataset.view.filled.50-rows.cold: 1 views did not fill",
  ]);
});

Deno.test("bench datasets: a small run fills every view and edits every time", async () => {
  // The times are held to their budgets by `deno task benchmark:datasets`, not here.
  const measured = await run(1, 200);
  assert(Number.isFinite(measured.firstEditP95Ms));
  assertEquals(measured.failed, 0);
});

Deno.test("bench datasets: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(1)), []);
});
