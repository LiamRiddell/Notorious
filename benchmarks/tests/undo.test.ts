import { assert, assertEquals } from "@std/assert";
import { checkBudget, run, type UndoResult } from "../undo.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (undo500P95Ms: number, undo5000P95Ms = 100, failed = 0): UndoResult => ({
  rounds: 20,
  undo500P50Ms: 1,
  undo500P95Ms,
  undo5000P95Ms,
  failed,
});

Deno.test("bench undo: both undos are held to their budgets, and a failed undo fails", () => {
  const file = budgetsFile([
    { id: "board.undo.500-blocks", limit: 50 },
    { id: "board.undo.5000-blocks", limit: 300 },
  ]);
  assertEquals(checkBudget(file, result(50, 300)), []);
  assertEquals(checkBudget(file, result(50.1, 300)), [
    "board.undo.500-blocks: 50.1 ms against 50 ms",
  ]);
  assertEquals(checkBudget(file, result(10, 300.1)), [
    "board.undo.5000-blocks: 300.1 ms against 300 ms",
  ]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no undo was measured"]);
  assertEquals(checkBudget(file, result(1, Number.NaN)), ["no large undo was measured"]);
  assertEquals(checkBudget(file, result(1, 1, 2)), [
    "board.undo.500-blocks: 2 undos did not undo and redo every block",
  ]);
  assertEquals(checkBudget({}, result(1)).length, 2);
});

Deno.test("bench undo: a small run undoes and redoes every block each round", () => {
  const measured = run(2, false);
  // The time is held to its budget by `deno task benchmark:undo`, not here: the test suite runs
  // files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.undo500P95Ms));
  assertEquals(measured.failed, 0);
});

Deno.test("bench undo: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 0.1)), []);
});
