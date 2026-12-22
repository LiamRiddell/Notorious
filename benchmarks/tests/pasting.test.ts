import { assert, assertEquals } from "@std/assert";
import { checkBudget, type PastingResult, run } from "../pasting.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (paste500P95Ms: number, failed = 0, paste5000P95Ms = 200): PastingResult => ({
  rounds: 20,
  paste500P50Ms: 1,
  paste500P95Ms,
  paste5000P95Ms,
  failed,
});

const BUDGETS = [
  { id: "board.clipboard-paste.500-cells", limit: 50 },
  { id: "board.clipboard-paste.5000-cells", limit: 600 },
];

Deno.test("bench pasting: the 500-cell paste is held to its budget, and a failed paste fails", () => {
  const file = budgetsFile(BUDGETS);
  assertEquals(checkBudget(file, result(50)), []);
  assertEquals(checkBudget(file, result(50.1)), [
    "board.clipboard-paste.500-cells: 50.1 ms against 50 ms",
  ]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no paste was measured"]);
  assertEquals(checkBudget(file, result(1, 2)), [
    "board.clipboard-paste.500-cells: 2 pastes did not add every sticky",
  ]);
  assertEquals(checkBudget({}, result(1)).length, 2);
});

Deno.test("bench pasting: the 5,000-cell paste is held to the bound the CRDT allows (#654)", () => {
  const file = budgetsFile(BUDGETS);
  assertEquals(checkBudget(file, result(10, 0, 600)), []);
  assertEquals(checkBudget(file, result(10, 0, 600.1)), [
    "board.clipboard-paste.5000-cells: 600.1 ms against 600 ms",
  ]);
  assertEquals(checkBudget(file, result(10, 0, Number.NaN)), ["no large paste was measured"]);
});

Deno.test("bench pasting: a small run adds every sticky each round", () => {
  const measured = run(2, false);
  // The time is held to its budget by `deno task benchmark:pasting`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.paste500P95Ms));
  assertEquals(measured.failed, 0);
});

Deno.test("bench pasting: the real budgets file holds the budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 0, 0.1)), []);
});
