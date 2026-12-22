/**
 * The dataset keystroke benchmark (0.21.0): its result is held to `canvas.keystroke`, a result
 * with nothing measured or a budgets file that is missing or damaged is a miss, and a short run on
 * a small dataset types through a real content worker and answers readings.
 */
import { assert, assertEquals } from "@std/assert";
import { checkBudgets, type KeystrokeReadings, measureKeystrokes } from "../datasetKeystroke.ts";
import { budgetsFile } from "./budgetFile.ts";

const FILE = budgetsFile([{ id: "canvas.keystroke", limit: 16 }]);

/**
 * Readings whose keystrokes took `p95` milliseconds at the 95th percentile.
 */
function readings(p95: number): KeystrokeReadings {
  return { rows: 50_000, keystrokes: 300, p50Ms: 1, p95Ms: p95, maxMs: p95, openMs: 900 };
}

Deno.test("bench dataset keystroke: a keystroke is held to canvas.keystroke, the open to no budget", () => {
  assertEquals(checkBudgets(FILE, readings(16)), []);
  assertEquals(checkBudgets(FILE, readings(16.1)), ["canvas.keystroke: 16.1 ms against 16 ms"]);
  assertEquals(checkBudgets(FILE, readings(Number.NaN)), [
    "canvas.keystroke: nothing was measured",
  ]);
  assertEquals(checkBudgets({}, readings(1)).length, 1);
  assertEquals(checkBudgets(null, readings(1)).length, 1);
});

Deno.test("bench dataset keystroke: a short run types into a window of a small dataset", async () => {
  const measured = await measureKeystrokes(10, 500);
  assertEquals([measured.rows, measured.keystrokes], [500, 10]);
  assert(Number.isFinite(measured.p95Ms) && measured.p95Ms > 0);
  assert(measured.maxMs >= measured.p95Ms && measured.p95Ms >= measured.p50Ms);
  assert(measured.openMs > 0);
});

Deno.test("bench dataset keystroke: a dataset with no rows is refused by name, not hung on", async () => {
  let thrown: unknown = null;
  try {
    await measureKeystrokes(1, 0);
  } catch (error) {
    thrown = error;
  }
  assert(thrown instanceof Error);
});
