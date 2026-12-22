import { assert, assertEquals } from "@std/assert";
import { checkBudget, type RelationshipsResult, run } from "../relationships.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (
  editP95Ms: number,
  readP95Ms = 1,
  graphP95Ms = 1,
  failed = 0,
): RelationshipsResult => ({
  blocks: 10_000,
  rounds: 100,
  editP95Ms,
  readP95Ms,
  graphP95Ms,
  failed,
});

Deno.test("bench relationships: each time is held to its budget, and a read with none fails", () => {
  const file = budgetsFile([
    { id: "relationships.edit.10k", limit: 1 },
    { id: "relationships.read.10k", limit: 10 },
    { id: "relationships.graph.1k", limit: 10 },
  ]);
  assertEquals(checkBudget(file, result(1, 10, 10)), []);
  assertEquals(checkBudget(file, result(1.1)), ["relationships.edit.10k: 1.1 ms against 1 ms"]);
  assertEquals(checkBudget(file, result(0.5, 10.1)), [
    "relationships.read.10k: 10.1 ms against 10 ms",
  ]);
  assertEquals(checkBudget(file, result(0.5, 1, 11)), [
    "relationships.graph.1k: 11 ms against 10 ms",
  ]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no index update was measured"]);
  assertEquals(checkBudget(file, result(0.5, 1, 1, 2)), [
    "relationships.read.10k: 2 reads answered no relationships",
  ]);
  assertEquals(checkBudget({}, result(0.5)).length, 3);
});

Deno.test("bench relationships: a small run updates the index and answers every read", () => {
  const measured = run(3, 300, 100);
  // The times are held to their budgets by `deno task benchmark:relationships`, not here: the
  // test suite runs files in parallel, so a time measured in it says more about the machine.
  assert(Number.isFinite(measured.editP95Ms));
  assert(Number.isFinite(measured.readP95Ms));
  assert(Number.isFinite(measured.graphP95Ms));
  assertEquals(measured.failed, 0);
});

Deno.test("bench relationships: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 0.1, 0.1)), []);
});
