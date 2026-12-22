import { assert, assertEquals } from "@std/assert";
import { measureHeld } from "../held.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { missedBudgets } from "../budgetCheck.ts";

Deno.test("held benchmark: a small board's pending chunks are all read and none is held", async () => {
  const readings = await measureHeld(300, 12);
  assertEquals(readings.chunks, 12);
  assertEquals(readings.held, null);
  assert(Number.isFinite(readings.classifyMs) && readings.classifyMs >= 0);
});

Deno.test("held benchmark: the real budgets file holds its budget, and a reading past it is named", async () => {
  const file = await readBudgetsFile();
  assertEquals(missedBudgets(file, [{ id: "vault.held.classify.200-chunks", value: 1_999 }]), []);
  assertEquals(
    missedBudgets(file, [{ id: "vault.held.classify.200-chunks", value: 2_001 }]),
    ["vault.held.classify.200-chunks: 2001 ms against 2000 ms"],
  );
  assertEquals(
    missedBudgets(file, [{ id: "vault.held.classify.200-chunks", value: Number.NaN }]),
    ["vault.held.classify.200-chunks: nothing was measured"],
  );
});
