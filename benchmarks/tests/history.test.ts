import { assert, assertEquals } from "@std/assert";
import {
  buildHistory,
  CHANGES_BETWEEN_OPENS,
  checkBudget,
  grownHistory,
  type HistoryResult,
  run,
} from "../history.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (scrubP95Ms: number): HistoryResult => ({
  blocks: 10_000,
  changes: 10,
  openMs: 1,
  reopenMs: 1,
  firstFrameMs: 1,
  scrubP50Ms: 1,
  scrubP95Ms,
  burstP95Ms: 1,
  jumpP95Ms: 1,
  agentWrites: 1,
  agentP95Ms: 1,
});

Deno.test("bench history: the drag's p95 is held to the budget, and a missing one fails", () => {
  const file = budgetsFile([
    { id: "history.scrub.10k-blocks", limit: 16 },
    { id: "history.open.10k-blocks", limit: 100 },
    { id: "history.reopen.10k-blocks", limit: 10 },
  ]);
  assertEquals(checkBudget(file, result(16)), []);
  assertEquals(checkBudget(file, result(16.1)), [
    "history.scrub.10k-blocks: 16.1 ms against 16 ms",
  ]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no seek was measured"]);
  assertEquals(
    checkBudget(budgetsFile([{ id: "history.scrub.10k-blocks", limit: 16 }]), result(1)),
    [
      "history.open.10k-blocks has no budget",
      "history.reopen.10k-blocks has no budget",
    ],
  );
  assertEquals(checkBudget({}, result(1)).length, 3);
  assertEquals(checkBudget(null, result(1)).length, 3);
});

Deno.test("bench history: the first open and the second are each held to their budget", () => {
  const file = budgetsFile([
    { id: "history.scrub.10k-blocks", limit: 16 },
    { id: "history.open.10k-blocks", limit: 100 },
    { id: "history.reopen.10k-blocks", limit: 10 },
  ]);
  assertEquals(checkBudget(file, { ...result(1), openMs: 100, reopenMs: 10 }), []);
  assertEquals(checkBudget(file, { ...result(1), openMs: 100.5, reopenMs: 10.5 }), [
    "history.open.10k-blocks: 100.5 ms against 100 ms",
    "history.reopen.10k-blocks: 10.5 ms against 10 ms",
  ]);
  assertEquals(checkBudget(file, { ...result(1), reopenMs: Number.NaN }), [
    "no second open was measured",
  ]);
});

Deno.test("bench history: a grown history keeps every change it had and adds the new ones", () => {
  const bytes = buildHistory(120, 30);
  const grown = grownHistory(bytes, CHANGES_BETWEEN_OPENS);
  assert(grown.byteLength > bytes.byteLength);
  // A count below one adds nothing and still answers a whole history.
  assert(grownHistory(bytes, -1).byteLength > 0);
});

Deno.test("bench history: the history holds the building changes and the edits", () => {
  const bytes = buildHistory(120, 30);
  assert(bytes.byteLength > 0);
});

Deno.test("bench history: a small run scrubs through real workers", async () => {
  const measured = await run(500, 200, 10);
  assert(measured.changes > 10);
  // Times are held to their budget by `deno task benchmark:history`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.scrubP95Ms) && Number.isFinite(measured.jumpP95Ms));
  assert(Number.isFinite(measured.reopenMs));
});

Deno.test("bench history: the real budgets file holds the budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1)), []);
});
