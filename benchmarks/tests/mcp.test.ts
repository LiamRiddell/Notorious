import { assertEquals } from "@std/assert";
import { checkBudgets, type McpResult, run } from "../mcp.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (readP95Ms: number, writeToAllP95Ms: number, agents = 50): McpResult => ({
  agents,
  seconds: 1,
  reads: 10,
  writes: 10,
  readP95Ms,
  writeToAllP95Ms,
  writeToAllMaxMs: writeToAllP95Ms,
});

const FILE = budgetsFile([
  { id: "mcp.read.p95", limit: 10 },
  { id: "mcp.write-to-all", limit: 50 },
  { id: "mcp.agents-per-board", limit: 50, kind: "min", unit: "agents" },
]);

Deno.test("bench mcp: reads, writes and the agent count are each held to their budget", () => {
  assertEquals(checkBudgets(FILE, result(10, 50)), []);
  assertEquals(checkBudgets(FILE, result(10.1, 50)), ["mcp.read.p95: 10.1 ms against 10 ms"]);
  assertEquals(checkBudgets(FILE, result(1, 50.1)), ["mcp.write-to-all: 50.1 ms against 50 ms"]);
  assertEquals(checkBudgets(FILE, result(1, 1, 49)), [
    "mcp.agents-per-board: 49 agents against 50 agents",
  ]);
  assertEquals(checkBudgets(FILE, result(Number.NaN, Number.POSITIVE_INFINITY)), [
    "mcp.read.p95: nothing was measured",
    "mcp.write-to-all: nothing was measured",
  ]);
  assertEquals(checkBudgets({}, result(1, 1)).length, 3);
  assertEquals(checkBudgets(null, result(1, 1)).length, 3);
});

Deno.test("bench mcp: a short run measures reads and writes that reach everyone", async () => {
  const measured = await run(1);
  assertEquals(measured.agents, 50);
  assertEquals(measured.reads > 0 && measured.writes > 0, true);
  assertEquals(
    Number.isFinite(measured.readP95Ms) && Number.isFinite(measured.writeToAllP95Ms),
    true,
  );
});

Deno.test("bench mcp: the real budgets file holds the budgets this benchmark checks", async () => {
  assertEquals(checkBudgets(await readBudgetsFile(), result(0.1, 0.1)), []);
});
