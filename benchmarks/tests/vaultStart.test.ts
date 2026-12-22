/**
 * @module
 * The vault start benchmark (ADR-0434 §19): a short run makes vaults through the real core and
 * opens each one before, timing every step, and the budgets fail a reading past them. Hostile: a
 * reading that is not a number is a miss.
 */
import { assert, assertEquals } from "@std/assert";
import { missedBudgets, readBudgetsFile } from "../budgetCheck.ts";
import { run } from "../vaultStart.ts";

Deno.test("vault start benchmark: each vault made and opened is timed", async () => {
  const timings = await run(2);
  assertEquals(timings.length, 1, "the first round warms and is not counted");
  for (const timing of timings) {
    assert(timing.spawnMs > 0 && timing.createMs > 0 && timing.openMs > 0);
  }
});

Deno.test("vault start benchmark: a reading past the budget, or none, is a miss", async () => {
  const file = await readBudgetsFile();
  const cases: readonly [string, number, number][] = [
    ["core.vault.create.ready", 1_000, 2_000],
    ["core.vault.open.ready", 500, 1_500],
  ];
  for (const [id, within, past] of cases) {
    assertEquals(missedBudgets(file, [{ id, value: within }]), []);
    assertEquals(missedBudgets(file, [{ id, value: past }]).length, 1);
    assertEquals(missedBudgets(file, [{ id, value: Number.NaN }]).length, 1);
  }
});
