import { assertEquals } from "@std/assert";
import { readBudgetsFile } from "../budgetCheck.ts";
import { checkBudgets } from "../vault.ts";
import { budgetsFile } from "./budgetFile.ts";

const FILE = budgetsFile([
  { id: "canvas.open.1k-blocks", limit: 1000 },
  { id: "vault.open.10k-blocks", limit: 1000 },
]);

const sizes = (small: number, large: number) => [
  { blocks: 1000, openFromSnapshotMs: small },
  { blocks: 10_000, openFromSnapshotMs: large },
  { blocks: 50_000, openFromSnapshotMs: 99_999 },
];

Deno.test("bench vault: each cold open is held to the budget for its board size", () => {
  assertEquals(checkBudgets(FILE, sizes(1000, 999)), []);
  assertEquals(checkBudgets(FILE, sizes(1001, 1000)), [
    "canvas.open.1k-blocks: 1001 ms against 1000 ms",
  ]);
});

Deno.test("bench vault: a size never measured, or a budget not held whole, is a miss", () => {
  assertEquals(checkBudgets(FILE, []), [
    "canvas.open.1k-blocks: no board of 1000 blocks was measured",
    "vault.open.10k-blocks: no board of 10000 blocks was measured",
  ]);
  for (const file of [null, {}, { budgets: [{ id: "canvas.open.1k-blocks", limit: 1 }] }]) {
    assertEquals(checkBudgets(file, sizes(1, 1)).length, 2);
  }
});

Deno.test("bench vault: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudgets(await readBudgetsFile(), sizes(1, 1)), []);
});
