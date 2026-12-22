import { assert, assertEquals } from "@std/assert";
import { checkBudget, type ConnectorResult, measurePan, measureZoomStep } from "../connectors.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (panP95Ms: number, zoomStepP95Ms: number): ConnectorResult => ({
  rounds: 30,
  dragP95Ms: 0.1,
  hubP95Ms: 0.1,
  dashedP95Ms: 0.1,
  elbowedP95Ms: 0.1,
  curvedP95Ms: 0.1,
  panP95Ms,
  zoomStepP95Ms,
});

Deno.test("bench connectors: a pan and a zoom step are held to their budgets", () => {
  const file = budgetsFile([
    { id: "canvas.connectors.drag-200-of-10k", limit: 4 },
    { id: "canvas.connectors.hub-10k", limit: 16 },
    { id: "canvas.connectors.dashes-10k", limit: 16 },
    { id: "canvas.connectors.elbowed-1000", limit: 4 },
    { id: "canvas.connectors.curved-1000", limit: 4 },
    { id: "canvas.connectors.pan-10k", limit: 2 },
    { id: "canvas.connectors.zoom-step-10k", limit: 16 },
  ]);
  assertEquals(checkBudget(file, result(2, 16)), []);
  assertEquals(checkBudget(file, result(2.1, 1)), [
    "canvas.connectors.pan-10k: 2.1 ms against 2 ms",
  ]);
  assertEquals(checkBudget(file, result(1, Number.NaN)), ["no zoom step was measured"]);
});

Deno.test("bench connectors: a pan and a zoom step each time every round", () => {
  // Times are held to their budget by `deno task benchmark:connectors`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  const panned = measurePan(3);
  const stepped = measureZoomStep(3);
  assertEquals(panned.length, 3);
  assertEquals(stepped.length, 3);
  assert([...panned, ...stepped].every(Number.isFinite));
});

Deno.test("bench connectors: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 0.1)), []);
});
