/**
 * The freeing benchmark (#1533): a short run closes boards both ways and reads what each cost; the
 * longest held is the larger of one board's free and a batch of finalizers; and its budget is
 * listed at 16 ms.
 */
import { assert, assertEquals } from "@std/assert";
import { longestHeldMs, measureFreeing } from "../freeing.ts";
import { readBudgetsFile } from "../budgetCheck.ts";

Deno.test("bench freeing: a short run closes boards both ways and reads each", async () => {
  const readings = await measureFreeing(4, 50);
  for (const closing of [readings.letGo, readings.inTurn]) {
    assert(Number.isFinite(closing.longestFreeMs) && closing.longestFreeMs >= 0);
    assert(Number.isFinite(closing.longestFinalizerBatchMs));
    assert(closing.finalizersRun >= 0);
  }
  assertEquals(readings.letGo.longestFreeMs, 0, "boards let go are never freed by hand");
});

Deno.test("bench freeing: the longest held is a free or a batch of finalizers", () => {
  const closing = {
    longestFreeMs: 3,
    longestFinalizerBatchMs: 9,
    finalizersRun: 10,
    longestGapAfterCollectionMs: 40,
  };
  assertEquals(longestHeldMs(closing), 9);
  assertEquals(longestHeldMs({ ...closing, longestFreeMs: 12 }), 12);
});

Deno.test("bench freeing: its budget is listed at 16 ms", async () => {
  const budgets = Reflect.get(Object(await readBudgetsFile()), "budgets");
  assert(Array.isArray(budgets));
  const found = budgets.find((budget) =>
    Reflect.get(Object(budget), "id") === "core.free.closed-boards"
  );
  assertEquals(Reflect.get(Object(found), "limit"), 16);
});
