import { assert, assertEquals } from "@std/assert";
import { checkBudget, run, type TextFitResult } from "../textFit.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (p95Ms: number): TextFitResult => ({
  characters: 3_000,
  rounds: 200,
  p50Ms: 0.1,
  p95Ms,
});

Deno.test("bench text fit: the fit is held to its budget", () => {
  const file = budgetsFile([{ id: "canvas.sticky-fit", limit: 2 }]);
  assertEquals(checkBudget(file, result(2)), []);
  assertEquals(checkBudget(file, result(2.1)), ["canvas.sticky-fit: 2.1 ms against 2 ms"]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no fit was measured"]);
  assertEquals(checkBudget({}, result(1)).length, 1);
});

Deno.test("bench text fit: a small run fits a text of the length asked", () => {
  // The time is held to its budget by `deno task benchmark:text-fit`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  const measured = run(5, 300);
  assertEquals([measured.characters, measured.rounds], [300, 5]);
  assert(Number.isFinite(measured.p95Ms) && measured.p95Ms >= 0);
});
