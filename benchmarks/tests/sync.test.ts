import { assertEquals } from "@std/assert";
import { checkBudgets, type SyncResult } from "../sync.ts";
import { budgetsFile } from "./budgetFile.ts";

const BUDGETS = budgetsFile([
  { id: "core.switch.1k-blocks", limit: 100 },
  { id: "core.keystroke.20-agents", limit: 16 },
  { id: "core.agent-write.20-boards", limit: 50 },
  { id: "vault.open.10k-blocks", limit: 1_000 },
]);

const GOOD: SyncResult = {
  keystrokeP95Ms: 3,
  keystrokeP95SyncingMs: 3.4,
  agentWriteP95Ms: 14,
  agentWriteP95SyncingMs: 15,
  switchP95Ms: 12,
  switchP95SyncingMs: 13,
  openMaxMs: 640,
  openMaxSyncingMs: 660,
  passes: 40,
};

Deno.test("sync benchmark: a run with sync inside every budget passes", () => {
  assertEquals(checkBudgets(BUDGETS, GOOD), []);
});

Deno.test("sync benchmark: the measures with sync running are the ones held to the budgets", () => {
  // A quiet run past a budget is the core benchmark's to catch; this one holds the syncing run.
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, keystrokeP95Ms: 30 }), []);
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, keystrokeP95SyncingMs: 17 }), [
    "core.keystroke.20-agents: 17 ms against 16 ms",
  ]);
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, openMaxSyncingMs: 1_001 }), [
    "vault.open.10k-blocks: 1001 ms against 1000 ms",
  ]);
});

Deno.test("sync benchmark: a run in which no pass ended proves nothing, and says so", () => {
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, passes: 0 }), [
    "sync: no pass ended while the measures ran",
  ]);
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, agentWriteP95SyncingMs: Number.NaN }), [
    "core.agent-write.20-boards: nothing was measured",
  ]);
});
