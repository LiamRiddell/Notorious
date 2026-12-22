import { assert, assertEquals } from "@std/assert";
import {
  checkBudget,
  checkStepBudget,
  type ContentResult,
  measureStep,
  run,
} from "../contentEdits.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (keystrokeP95Ms: number, failed = 0): ContentResult => ({
  rounds: 20,
  keystrokeP50Ms: 1,
  keystrokeP95Ms,
  paste100P95Ms: 1,
  versionP95Ms: 0.1,
  failed,
});

Deno.test("bench content: a keystroke is held to its budget, and a refused plan fails", () => {
  const file = budgetsFile([{ id: "content.plan.keystroke", limit: 16 }]);
  assertEquals(checkBudget(file, result(16)), []);
  assertEquals(checkBudget(file, result(16.1)), ["content.plan.keystroke: 16.1 ms against 16 ms"]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no keystroke was measured"]);
  assertEquals(checkBudget(file, result(1, 3)), ["content.plan.keystroke: 3 plans were refused"]);
});

Deno.test("bench content: a small run applies every plan", () => {
  const measured = run(3);
  // The time is held to its budget by `deno task benchmark:content-edits`, not here.
  assert(Number.isFinite(measured.keystrokeP95Ms));
  assertEquals(measured.failed, 0);
});

Deno.test("bench content: the real budgets file holds the budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1)), []);
});

Deno.test("bench content: a background step finishes, and its longest slice is held to its budget", async () => {
  const file = budgetsFile([{ id: "content.step.longest-slice", limit: 16 }]);
  const step = {
    stepTotalMs: 100,
    slices: 20,
    planMs: 30,
    longestSliceMs: 16,
    takeInMs: 20,
    failed: 0,
  };
  assertEquals(checkStepBudget(file, step), []);
  assertEquals(checkStepBudget(file, { ...step, longestSliceMs: 17 }), [
    "content.step.longest-slice: 17 ms against 16 ms",
  ]);
  assertEquals(checkStepBudget(file, { ...step, failed: 1 }), [
    "content.step.longest-slice: the step did not finish",
  ]);
  const measured = await measureStep();
  assertEquals(measured.failed, 0);
  assert(measured.slices >= 1);
});
