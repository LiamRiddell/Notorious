import { assertEquals } from "@std/assert";
import {
  checkBudget,
  checkDuplicateBudget,
  checkMoveBudget,
  checkStyleBudget,
  type CollaborationResult,
  runDuplicate,
  runMove,
  runStyle,
} from "../collaboration.ts";
import { percentile } from "../sampling.ts";
import { budgetsFile } from "./budgetFile.ts";
import { readBudgetsFile } from "../budgetCheck.ts";

const result = (p95Ms: number): CollaborationResult => ({
  writers: 15,
  seconds: 1,
  commands: 10,
  p50Ms: 1,
  p95Ms,
  p99Ms: p95Ms,
  maxMs: p95Ms,
});

Deno.test("bench collab: percentiles pick the sample at or above the rank", () => {
  const sorted = Array.from({ length: 100 }, (_, i) => i + 1);
  assertEquals(percentile(sorted, 50), 50);
  assertEquals(percentile(sorted, 95), 95);
  assertEquals(percentile(sorted, 100), 100);
  assertEquals(percentile(sorted, 0), 1);
  assertEquals(percentile([7], 95), 7);
  assertEquals(Number.isNaN(percentile([], 95)), true);
});

Deno.test("bench collab: the p95 is held to the budget, and a missing budget or sample fails", () => {
  const file = budgetsFile([{ id: "collab.change-to-all.15-writers", limit: 50 }]);
  assertEquals(checkBudget(file, result(49.9)), []);
  assertEquals(checkBudget(file, result(50)), []);
  assertEquals(checkBudget(file, result(50.1)), [
    "collab.change-to-all.15-writers: 50.1 ms against 50 ms",
  ]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no change was measured"]);
  assertEquals(checkBudget({}, result(1)).length, 1);
  assertEquals(checkBudget(null, result(1)).length, 1);
});

Deno.test("bench collab: the real budgets file holds the budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1)), []);
});

Deno.test("bench collab: a 10,000-block restyle is compared with its own budget", async () => {
  const style = { blocks: 10_000, writers: 2, rounds: 12, p50Ms: 1, p95Ms: 49, maxMs: 49 };
  assertEquals(checkStyleBudget(await readBudgetsFile(), style), []);
  assertEquals(checkStyleBudget(await readBudgetsFile(), { ...style, p95Ms: 150 }), [
    "collab.style-to-all.10k-blocks: 150 ms against 50 ms",
  ]);
});

Deno.test("bench collab: a 1,000-block duplicate is compared with its own budget", async () => {
  const duplicate = { blocks: 1_000, writers: 15, rounds: 8, p50Ms: 1, p95Ms: 49, maxMs: 49 };
  assertEquals(checkDuplicateBudget(await readBudgetsFile(), duplicate), []);
  assertEquals(checkDuplicateBudget(await readBudgetsFile(), { ...duplicate, p95Ms: 400 }), [
    "collab.duplicate-to-all.1k-blocks: 400 ms against 50 ms",
  ]);
});

Deno.test("bench collab: duplicating a small board reaches every client", async () => {
  const result = await runDuplicate(3, 50);
  assertEquals([result.blocks, result.writers, result.rounds], [50, 3, 8]);
  assertEquals(Number.isFinite(result.p95Ms), true);
});

Deno.test("bench collab: restyling a small board reaches both clients", async () => {
  const result = await runStyle(2, 200);
  assertEquals([result.blocks, result.writers, result.rounds], [200, 2, 12]);
  assertEquals(Number.isFinite(result.p95Ms), true);
});

Deno.test("bench collab: a 10,000-block drag is compared with its own budget", async () => {
  const drag = { blocks: 10_000, writers: 2, rounds: 8, p50Ms: 1, p95Ms: 49, maxMs: 49 };
  assertEquals(checkMoveBudget(await readBudgetsFile(), drag), []);
  assertEquals(checkMoveBudget(await readBudgetsFile(), { ...drag, p95Ms: 150 }), [
    "collab.move-to-all.10k-blocks: 150 ms against 50 ms",
  ]);
  assertEquals(checkMoveBudget(await readBudgetsFile(), { ...drag, p95Ms: Number.NaN }), [
    "no drag was measured",
  ]);
});

Deno.test("bench collab: dragging every block of a small board reaches both clients", async () => {
  const result = await runMove(2, 600);
  assertEquals([result.blocks, result.writers, result.rounds], [600, 2, 8]);
  assertEquals(Number.isFinite(result.p95Ms), true);
});
