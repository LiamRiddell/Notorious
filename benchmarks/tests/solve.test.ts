import { assert, assertEquals } from "@std/assert";
import { evaluateNote, makeEngine } from "../../packages/solve-engine/src/evaluate.ts";
import { checkBudget, noteOf, run, type SolveResult } from "../solve.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (p95Ms: number): SolveResult => ({
  lines: 400,
  rounds: 30,
  coldMs: 100,
  p50Ms: 1,
  p95Ms,
});

Deno.test("bench solve: a note's work-out is held to its budget", () => {
  const file = budgetsFile([{ id: "solve.note", limit: 50 }]);
  assertEquals(checkBudget(file, result(50)), []);
  assertEquals(checkBudget(file, result(50.1)), ["solve.note: 50.1 ms against 50 ms"]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no work-out was measured"]);
  assertEquals(checkBudget({}, result(1)).length, 1);
});

Deno.test("bench solve: the real budgets file holds the budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(1)), []);
});

Deno.test("bench solve: the note is names, sums in pounds and prose, each sum answered", () => {
  assertEquals(noteOf(4), [
    "item0 = 1 * 2 GBP",
    "item0 + 1 GBP",
    "item0 + 2 GBP",
    "Book item 0 before Friday",
  ]);
  // Every line but the prose has a result, none an error, so the work-out is the real one.
  const lines = evaluateNote(makeEngine(), noteOf(8).join("\n"));
  assertEquals(lines.map((line) => line.line), [0, 1, 2, 4, 5, 6]);
  assertEquals(lines.map((line) => line.text).slice(0, 3), ["£2.00", "£3.00", "£4.00"]);
  assert(lines.every((line) => !line.error));
  // Boundary: no lines, and one.
  assertEquals(noteOf(0), []);
  assertEquals(noteOf(1), ["item0 = 1 * 2 GBP"]);
  // Hostile counts never throw: a negative or missing count is no lines, a fraction its whole.
  assertEquals(noteOf(-1), []);
  assertEquals(noteOf(Number.NaN), []);
  assertEquals(noteOf(2.5).length, 2);
});

Deno.test("bench solve: a small run works out a note of the length asked", () => {
  // The time is held to its budget by `deno task benchmark:solve`, not here: the test suite runs
  // files in parallel, so a time measured in it says more about the machine than the code.
  const measured = run(3, 12);
  assertEquals([measured.lines, measured.rounds], [12, 3]);
  assert(Number.isFinite(measured.p95Ms) && measured.p95Ms >= 0);
  assert(Number.isFinite(measured.coldMs) && measured.coldMs >= 0);
  // Boundary: a one line note still runs, its one line typed over each round.
  assertEquals(run(1, 1).lines, 1);
});
