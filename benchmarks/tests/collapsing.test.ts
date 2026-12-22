import { assert, assertEquals } from "@std/assert";
import { checkBudget, type CollapsingResult, measureStart, run } from "../collapsing.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (
  collapseP95Ms: number,
  failed = 0,
  settledP95Ms = 1,
  importedP95Ms = 1,
): CollapsingResult => ({
  cards: 10_000,
  rounds: 30,
  collapseP50Ms: 1,
  collapseP95Ms,
  failed,
  opened: { p50Ms: 50, p95Ms: 60 },
  settled: { p50Ms: 1, p95Ms: settledP95Ms },
  imported: { p50Ms: 1, p95Ms: importedP95Ms },
});

const BUDGETS = [
  { id: "cards.collapse.10k", limit: 16 },
  { id: "cards.collapse.opened.10k", limit: 16 },
  { id: "cards.collapse.imported.10k", limit: 16 },
];

Deno.test("bench collapsing: the collapse time is held to its budget, and a failed collapse fails", () => {
  const file = budgetsFile(BUDGETS);
  assertEquals(checkBudget(file, result(16)), []);
  assertEquals(checkBudget(file, result(16.1)), ["cards.collapse.10k: 16.1 ms against 16 ms"]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no collapse was measured"]);
  assertEquals(checkBudget(file, result(1, 2)), [
    "cards.collapse.10k: 2 collapses did not collapse the board",
  ]);
  assertEquals(checkBudget({}, result(1)).length, 3);
});

Deno.test("bench collapsing: the first collapse after a board opens and after an import is held to a budget of its own", () => {
  const file = budgetsFile(BUDGETS);
  assertEquals(checkBudget(file, result(1, 0, 16, 16)), []);
  assertEquals(checkBudget(file, result(1, 0, 16.1, 1)), [
    "cards.collapse.opened.10k: 16.1 ms against 16 ms",
  ]);
  assertEquals(checkBudget(file, result(1, 0, 1, 40)), [
    "cards.collapse.imported.10k: 40 ms against 16 ms",
  ]);
  assertEquals(checkBudget(file, result(1, 0, Number.NaN, Number.NaN)), [
    "no collapse of an opened board was measured",
    "no collapse after an import was measured",
  ]);
});

Deno.test("bench collapsing: a small run expands and collapses every card each round", async () => {
  const measured = await run(2, 300, 2);
  // The time is held to its budget by `deno task benchmark:collapsing`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.collapseP95Ms));
  assertEquals(measured.failed, 0);
  for (const figures of [measured.opened, measured.settled, measured.imported]) {
    assert(Number.isFinite(figures.p95Ms));
  }
});

Deno.test("bench collapsing: each start collapses every card of a board opened from its bytes", async () => {
  for (const start of ["opened", "settled", "imported"] as const) {
    const measured = await measureStart(start, 2, 300);
    assertEquals(measured.times.length, 2, start);
    assertEquals(measured.failed, 0, start);
  }
});

Deno.test("bench collapsing: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1)), []);
});
