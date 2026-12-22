import { assert, assertEquals } from "@std/assert";
import {
  type AvoidingResult,
  checkBudget,
  detouredLines,
  measureCold,
  measureDrag,
  measurePan,
  measureZoomStep,
} from "../avoiding.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (dragP95Ms: number, coldMs: number): AvoidingResult => ({
  rounds: 30,
  dragP95Ms,
  zoomStepP95Ms: 0.1,
  panP95Ms: 0.1,
  coldMs,
});

Deno.test("bench avoiding: a drag and a cold search are held to their budgets", () => {
  const file = budgetsFile([
    { id: "canvas.connectors.avoid-drag-10k", limit: 4 },
    { id: "canvas.connectors.avoid-zoom-step-10k", limit: 8 },
    { id: "canvas.connectors.avoid-pan-10k", limit: 2 },
    { id: "canvas.connectors.avoid-cold-2000", limit: 250 },
  ]);
  assertEquals(checkBudget(file, result(4, 250)), []);
  assertEquals(checkBudget(file, result(4.1, 1)), [
    "canvas.connectors.avoid-drag-10k: 4.1 ms against 4 ms",
  ]);
  assertEquals(checkBudget(file, result(1, Number.NaN)), ["no avoiding line was searched"]);
});

Deno.test("bench avoiding: every frame times, and the lines it times really bend", () => {
  // Times are held to their budgets by `deno task benchmark:avoiding`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  const dragged = measureDrag(3);
  const stepped = measureZoomStep(3);
  const panned = measurePan(3);
  assertEquals([dragged.length, stepped.length, panned.length], [3, 3, 3]);
  assert([...dragged, ...stepped, ...panned, measureCold()].every(Number.isFinite));
  assertEquals(detouredLines(), 2000, "each avoiding line goes round the block between its ends");
});

Deno.test("bench avoiding: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 0.1)), []);
});
