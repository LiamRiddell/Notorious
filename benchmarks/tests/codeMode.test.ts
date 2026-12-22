/**
 * Code Mode's budgets are measured and met, read from `benchmarks/budgets.json` (ADR-0413).
 */
import { assert, assertEquals } from "@std/assert";
import { missedBudgets, readBudgetsFile } from "../budgetCheck.ts";
import { codeModeMeasurements, measurePreamble } from "../codeMode.ts";

Deno.test("code mode benchmark: the shipped preamble meets its budget in budgets.json", async () => {
  assertEquals(missedBudgets(await readBudgetsFile(), codeModeMeasurements()), []);
});

Deno.test("code mode benchmark: every measurement has a budget", async () => {
  const unbudgeted = missedBudgets(await readBudgetsFile(), codeModeMeasurements())
    .filter((miss) => miss.includes("has no budget"));
  assertEquals(unbudgeted, []);
  const { characters, tokens } = measurePreamble();
  assert(characters > 0 && tokens > 0);
});
