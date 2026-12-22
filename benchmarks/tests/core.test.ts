import { assertEquals } from "@std/assert";
import { checkBudgets, type CoreResult, notYetHeld } from "../core.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const BUDGETS = budgetsFile([
  { id: "core.switch.1k-blocks", limit: 100 },
  { id: "core.keystroke.20-agents", limit: 16 },
  { id: "core.agent-write.20-boards", limit: 50 },
  { id: "core.request.p95", limit: 2 },
  { id: "core.restart.usable-again", limit: 15_000 },
  { id: "core.board-recovery.1k-blocks", limit: 1_000 },
  { id: "core.memory.50-boards", limit: 1500, unit: "MB" },
  { id: "core.board-cost.error", limit: 25, unit: "percent" },
  { id: "core.memory.50-boards-10-tables", limit: 1500, unit: "MB" },
]);

const GOOD: CoreResult = {
  switchP95Ms: 14,
  keystrokeMaxMs: 10,
  keystrokeP95Ms: 3,
  agentWriteP95Ms: 20,
  requestP95Ms: 0.6,
  restartMaxMs: 3_900,
  recoveryMaxMs: 290,
  memoryMb: 1176,
  memoryWithTablesMb: 1400,
  boardCostErrorPercent: 17,
};

Deno.test("core benchmark: a run within every budget passes", () => {
  assertEquals(checkBudgets(BUDGETS, GOOD), []);
});

Deno.test("core benchmark: each budget missed is named, and so is one with nothing measured", () => {
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, keystrokeP95Ms: 17, memoryMb: Number.NaN }), [
    "core.keystroke.20-agents: 17 ms against 16 ms",
    "core.memory.50-boards: nothing was measured",
  ]);
});

Deno.test("core benchmark: a restart is held to its budget at the limit and past it (#1355)", () => {
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, restartMaxMs: 15_000 }), []);
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, restartMaxMs: 15_001 }), [
    "core.restart.usable-again: 15001 ms against 15000 ms",
  ]);
});

Deno.test("core benchmark: no restart measured is a miss that says so, never a pass", () => {
  // The slowest of no samples is minus infinity, which would pass a maximum if it were read.
  for (const restartMaxMs of [Math.max(), Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(checkBudgets(BUDGETS, { ...GOOD, restartMaxMs }), [
      "core.restart.usable-again: no restart was measured",
    ]);
  }
});

Deno.test("core benchmark: a board's recovery is held to its budget at the limit and past it (#1445)", () => {
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, recoveryMaxMs: 1_000 }), []);
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, recoveryMaxMs: 1_001 }), [
    "core.board-recovery.1k-blocks: 1001 ms against 1000 ms",
  ]);
});

Deno.test("core benchmark: no recovery measured is a miss that says so, never a pass", () => {
  for (const recoveryMaxMs of [Math.max(), Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(checkBudgets(BUDGETS, { ...GOOD, recoveryMaxMs }), [
      "core.board-recovery.1k-blocks: no recovery was measured",
    ]);
  }
});

Deno.test("core benchmark: the board cost is held to 25 percent at the limit and past it, and none measured is a miss (#1667)", () => {
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, boardCostErrorPercent: 25 }), []);
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, boardCostErrorPercent: 25.1 }), [
    "core.board-cost.error: 25.1 percent against 25 percent",
  ]);
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, boardCostErrorPercent: Number.NaN }), [
    "core.board-cost.error: nothing was measured",
  ]);
});

Deno.test("core benchmark: fifty boards with ten tables is reported against 1,500 MB, never failed (#1667)", () => {
  assertEquals(notYetHeld(BUDGETS, GOOD), []);
  assertEquals(notYetHeld(BUDGETS, { ...GOOD, memoryWithTablesMb: 1900 }), [
    "core.memory.50-boards-10-tables: 1900 MB against 1500 MB",
  ]);
  assertEquals(notYetHeld(BUDGETS, { ...GOOD, memoryWithTablesMb: Number.NaN }), [
    "core.memory.50-boards-10-tables: nothing was measured",
  ]);
  assertEquals(checkBudgets(BUDGETS, { ...GOOD, memoryWithTablesMb: 1900 }), []);
});

Deno.test("core benchmark: a budgets file without the core's budgets fails every check", () => {
  for (const file of [null, {}, { budgets: "none" }, { budgets: [] }]) {
    assertEquals(checkBudgets(file, GOOD).length, 8);
  }
});

Deno.test("core benchmark: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudgets(await readBudgetsFile(), GOOD), []);
});
