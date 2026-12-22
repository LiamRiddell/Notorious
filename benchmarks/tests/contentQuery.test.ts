import { assert, assertEquals } from "@std/assert";
import { checkBudget, type QueryResult, run } from "../contentQuery.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (coldP95Ms: number, warmP95Ms: number, failed = 0): QueryResult => ({
  rows: 50_000,
  coldRounds: 20,
  coldP50Ms: 1,
  coldP95Ms,
  warmP50Ms: 0.1,
  warmP95Ms,
  keystrokeP95Ms: 1,
  failed,
});

Deno.test("bench content query: cold and warm windows are held to their budgets", () => {
  const file = budgetsFile([
    { id: "content.query.50k-rows.cold", limit: 150 },
    { id: "content.query.50k-rows.warm", limit: 16 },
  ]);
  assertEquals(checkBudget(file, result(150, 16)), []);
  assertEquals(checkBudget(file, result(151, 16)), [
    "content.query.50k-rows.cold: 151 ms against 150 ms",
  ]);
  assertEquals(checkBudget(file, result(1, 17)), [
    "content.query.50k-rows.warm: 17 ms against 16 ms",
  ]);
  assertEquals(checkBudget(file, result(1, 1, 2)), [
    "content.query.50k-rows.warm: 2 windows were not whole",
  ]);
  assertEquals(checkBudget(file, result(Number.NaN, 1)), ["no cold window was measured"]);
});

Deno.test("bench content query: a small run answers every window whole", async () => {
  // The times are held to their budgets by `deno task benchmark:content-query`, not here.
  const measured = await run(1, 2_000);
  assert(Number.isFinite(measured.coldP95Ms));
  assertEquals(measured.failed, 0);
});

Deno.test("bench content query: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(1, 1)), []);
});
