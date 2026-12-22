/**
 * The agent content read benchmark (#1677): its result is held to `mcp.read.p95`, a result with
 * nothing measured or a budgets file that is missing or damaged is a miss, and a short run on a
 * small dataset reads the window through the real gateway, core and content worker.
 */
import { assert, assertEquals } from "@std/assert";
import { DEFAULT_BUDGET } from "@notorious/mcp-gateway";
import {
  type AgentContentReadResult,
  checkBudgets,
  COLD_START_TARGET_MS,
  coldStartNote,
  READ_GAP_MS,
  run,
  WINDOW,
} from "../agentContentRead.ts";
import { budgetsFile } from "./budgetFile.ts";

const FILE = budgetsFile([{ id: "mcp.read.p95", limit: 10 }]);

/**
 * A result whose reads took `p95` milliseconds at the 95th percentile.
 */
function result(p95: number, cold = 900, tries = 1): AgentContentReadResult {
  return {
    rows: 50_000,
    rounds: 10,
    firstReadMs: cold,
    firstReadTries: tries,
    readP50Ms: 1,
    readP95Ms: p95,
    readMaxMs: p95,
  };
}

Deno.test("bench agent content read: the read is held to mcp.read.p95, and the first read is not", () => {
  assertEquals(checkBudgets(FILE, result(10)), []);
  assertEquals(checkBudgets(FILE, result(10.1)), ["mcp.read.p95: 10.1 ms against 10 ms"]);
  assertEquals(checkBudgets(FILE, result(Number.NaN)), ["mcp.read.p95: nothing was measured"]);
  assertEquals(checkBudgets({}, result(1)).length, 1);
  assertEquals(checkBudgets(null, result(1)).length, 1);
});

Deno.test("bench agent content read: a short run reads the window through the gateway, core and content worker", async () => {
  // A small dataset and a window near its end, so the run is quick.
  const measured = await run(2, 500, { ...WINDOW, start: 400 });
  assertEquals(measured.rounds, 2);
  assert(Number.isFinite(measured.readP95Ms) && measured.readP95Ms > 0);
  assert(measured.firstReadMs >= measured.readP50Ms);
  assert(measured.firstReadTries >= 1);
});

Deno.test("bench agent content read: a cold start over its target, or one a retry answered, is said and never hidden", () => {
  assertEquals(coldStartNote(result(1, COLD_START_TARGET_MS, 1)), null);
  assert(coldStartNote(result(1, 4_200, 1))?.includes("4200 ms against 1000 ms"));
  // A retry is named even when the answering try was quick, so the refused ones cannot hide.
  assert(coldStartNote(result(1, 500, 2))?.includes("after 2 tries"));
  // Nothing measured is over the target, as nothing measured is never a pass.
  assert(coldStartNote(result(1, Number.NaN, 1)) !== null);
  // The cold start never changes what the steady reads are held to.
  assertEquals(checkBudgets(FILE, result(5, 9_000, 3)), []);
});

Deno.test("bench agent content read: its reads are paced under a session's call budget, which is not raised", () => {
  // Reads a second at the gap are fewer than the budget refills, so no read is rate limited.
  assert(1000 / READ_GAP_MS < DEFAULT_BUDGET.perSecond);
  assertEquals(DEFAULT_BUDGET.perSecond, 50);
  assertEquals(DEFAULT_BUDGET.burst, 100);
});
