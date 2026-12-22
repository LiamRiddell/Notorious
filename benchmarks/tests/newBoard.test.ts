/**
 * @module
 * The new board benchmark (#2053): a short run makes boards through the real core and times each
 * step, and the budget fails a reading past it. Hostile: a reading that is not a number is a miss.
 */
import { assert, assertEquals } from "@std/assert";
import { missedBudgets, readBudgetsFile } from "../budgetCheck.ts";
import { readyMs, run } from "../newBoard.ts";

Deno.test("new board benchmark: each board made is followed and written, and its steps timed", async () => {
  const timings = await run(3);
  assertEquals(timings.length, 2, "the first round warms and is not counted");
  for (const timing of timings) {
    assert(timing.createMs > 0 && timing.followMs >= 0 && timing.writeMs > 0);
    assert(readyMs(timing) >= timing.createMs);
  }
});

Deno.test("new board benchmark: a reading past the budget, or none, is a miss", async () => {
  const file = await readBudgetsFile();
  assertEquals(missedBudgets(file, [{ id: "core.new-board.ready", value: 100 }]), []);
  assertEquals(missedBudgets(file, [{ id: "core.new-board.ready", value: 900 }]).length, 1);
  assertEquals(missedBudgets(file, [{ id: "core.new-board.ready", value: Number.NaN }]).length, 1);
});
