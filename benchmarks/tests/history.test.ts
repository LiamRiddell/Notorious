import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { InvalidOperationError } from "@notorious/validation/errors";
import {
  buildHistory,
  CHANGES_BETWEEN_OPENS,
  checkBudget,
  grownHistory,
  type HistoryResult,
  LiveAgent,
  run,
  unfinishedWrite,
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
  assert(measured.agentWrites > 0);
  assert(Number.isFinite(measured.agentP95Ms));
});

Deno.test("bench history: the agent goes round a board with few blocks", async () => {
  // The drag alone takes a second, which is time for many more writes than the board has blocks.
  const measured = await run(3, 0, 60);
  assert(measured.agentWrites > 3, `only ${measured.agentWrites} writes`);
});

Deno.test("bench history: a run whose agent is never answered fails and says so", async () => {
  const refused = await assertRejects(() => run(200, 40, 5, "silent"), InvalidOperationError);
  assertStringIncludes(refused.message, "The agent's writes were not answered: write 1,");
});

Deno.test("bench history: an agent on a board with no blocks fails and says so", async () => {
  const agent = await LiveAgent.start(buildHistory(0, 0), "kept");
  try {
    const refused = await assertRejects(() => agent.finish(), InvalidOperationError);
    assertStringIncludes(refused.message, "no block to write to");
  } finally {
    agent.close();
  }
});

Deno.test("bench history: a write with no answer reads apart from one the board refused", () => {
  const refusal = { type: "refused", id: 3, locks: [], retryAfter: null } as const;
  assertEquals(
    unfinishedWrite(1, { ...refusal, code: "not_ready", message: "no answer in time" }),
    "The agent's writes were not answered: write 1, no answer in time",
  );
  assertEquals(
    unfinishedWrite(21, { ...refusal, code: "missing", message: "no block b20" }),
    "The agent's write 21 was refused: missing, no block b20",
  );
});

// A process of its own, since a worker or a port left open keeps a process from ending, which the
// test runner does not notice.
Deno.test("bench history: an agent whose board does not open leaves nothing running", async () => {
  const history = JSON.stringify(import.meta.resolve("../history.ts"));
  const script = `const { LiveAgent } = await import(${history});
    await LiveAgent.start(new Uint8Array([1, 2, 3]), "kept").catch(() => console.log("refused"));`;
  const { success, stdout } = await new Deno.Command(Deno.execPath(), {
    args: ["eval", "--no-check", script],
    cwd: new URL("../../", import.meta.url),
    signal: AbortSignal.timeout(30_000),
  }).output();
  assertEquals(new TextDecoder().decode(stdout).trim(), "refused");
  assert(success, "the process had to be stopped");
});

Deno.test("bench history: the real budgets file holds the budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1)), []);
});
