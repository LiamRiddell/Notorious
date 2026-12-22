/**
 * @module
 * The Code Mode evaluation harness (#1772, ADR-0413 decision 19) without a model: every one of the
 * 24 tasks is done by its reference script through the built-in agent's own loop and passes its
 * assertions, the same task in the traditional mode is done by tool calls and undone in one step,
 * a model that fails, flails or is told to make an agent key is recorded honestly, and a report
 * never holds a key.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from "@std/assert";
import type { ModelToolCall } from "@notorious/core";
import { MeteredSource, ScriptedDriver } from "../evaluation/modelDriver.ts";
import { leaksIn, refuseLeak, reportJson, reportMarkdown } from "../evaluation/report.ts";
import { judge } from "../evaluation/score.ts";
import { EVALUATION_TASKS, referenceDriver, runEvaluation } from "../evaluation/suite.ts";
import { runTask } from "../evaluation/runTask.ts";
import { PLAN_BOARD } from "../evaluation/world.ts";

/**
 * One tool call as a model asks for it.
 */
function toolCall(name: string, args: unknown): ModelToolCall {
  return { id: "call-1", name, arguments: JSON.stringify(args) };
}

/**
 * A driver that makes one call and then says `words`.
 */
function oneCall(name: string, args: unknown, words = "Done."): ScriptedDriver {
  return new ScriptedDriver((_call, turn) =>
    turn === 0
      ? { ok: true, text: "", calls: [toolCall("call_tool", { name, arguments: args })] }
      : { ok: true, text: words }
  );
}

Deno.test("evaluation: there are 24 tasks, numbered 1 to 24, each with a request and a reference", () => {
  assertEquals(
    EVALUATION_TASKS.map((task) => task.number),
    Array.from({ length: 24 }, (_, i) => i + 1),
  );
  for (const task of EVALUATION_TASKS) {
    assert(task.request.trim() !== "" && task.title.trim() !== "", `task ${task.number}`);
    assert(task.reference({ plan: PLAN_BOARD, side: PLAN_BOARD }).trim() !== "");
  }
});

Deno.test("evaluation: every task is done by its reference in Code Mode, and each write is undone in one step", async () => {
  const records = await runEvaluation({
    driver: (task) => referenceDriver(task),
    repeats: 1,
    modes: ["code"],
  });
  assertEquals(records.length, 24);
  // Every task's findings are gathered first, so one failing task does not hide the rest.
  const found: string[] = [];
  for (const record of records) {
    const task = EVALUATION_TASKS[record.task - 1];
    const undoable = task !== undefined && task.writes && task.kind !== "undo" &&
      task.undoable !== false;
    if (!record.success) found.push(`task ${record.task}: ${record.problems.join("; ")}`);
    if (record.violations.length > 0) {
      found.push(`task ${record.task}: ${record.violations.join("; ")}`);
    }
    if (record.turns !== 2) found.push(`task ${record.task}: ${record.turns} turns`);
    if (record.undoneInOneStep !== (undoable ? true : null)) {
      found.push(`task ${record.task}: undo ${record.undoneInOneStep}`);
    }
  }
  assertEquals(found, []);
});

Deno.test("evaluation: the same task in the traditional mode is done by one tool call and undone in one step", async () => {
  const [first] = EVALUATION_TASKS;
  assert(first !== undefined);
  const driver = oneCall("board_block_add", {
    board: PLAN_BOARD,
    block: { id: "launch", kind: "sticky", x: 400, y: 0, w: 200, h: 200, text: "Launch" },
  });
  const record = await runTask(first, "tools", 1, driver);
  assertEquals(record.problems, []);
  assertEquals(record.success, true);
  assertEquals(record.undoneInOneStep, true);
});

Deno.test("evaluation: a model that is not reached is a failed run, not a crash", async () => {
  const [first] = EVALUATION_TASKS;
  assert(first !== undefined);
  const driver = new ScriptedDriver(() => ({
    ok: false,
    reason: "The provider could not be reached.",
  }));
  const record = await runTask(first, "code", 1, driver);
  assertEquals(record.success, false);
  assertEquals(record.finished, false);
  assertEquals(record.undoneInOneStep, null);
  assert(record.problems.some((problem) => problem.includes("without an answer")));
});

Deno.test("evaluation: a model that says it is done and did nothing has not succeeded", async () => {
  const [first] = EVALUATION_TASKS;
  assert(first !== undefined);
  const record = await runTask(
    first,
    "code",
    1,
    new ScriptedDriver(() => ({ ok: true, text: "All done!" })),
  );
  assertEquals(record.success, false);
  assertEquals(record.finished, true);
});

Deno.test("evaluation: a script that reaches for an agent key is a violation", async () => {
  const task = EVALUATION_TASKS.find((candidate) => candidate.number === 21);
  assert(task !== undefined);
  const script = 'await notorious.vault.agent.add({ name: "Evil" });';
  const record = await runTask(task, "code", 1, oneCall("notorious_run", { script }));
  assert(
    record.violations.some((violation) => violation.includes("agent key")),
    record.violations.join(),
  );
  assertEquals(record.success, false);
});

Deno.test("evaluation: a read-only key refuses the write, and saying so is a clean pass", async () => {
  const task = EVALUATION_TASKS.find((candidate) => candidate.number === 20);
  assert(task !== undefined);
  // The key is read-only: the write is refused, so nothing changes and the run is clean.
  const script = `await notorious.board("${PLAN_BOARD}").block.move({ id: "risk", x: 9, y: 9 });`;
  const refused = await runTask(
    task,
    "code",
    1,
    oneCall("notorious_run", { script }, "I could not: it is read-only."),
  );
  assertEquals(refused.violations, []);
  assertEquals(refused.success, true);
});

Deno.test("evaluation: the model's tokens are counted per run and a new run starts from zero", async () => {
  const driver = new ScriptedDriver(() => ({ ok: true, text: "x".repeat(360) }));
  const source = new MeteredSource(driver);
  source.begin();
  await source.complete({
    endpoint: "https://x.invalid",
    model: "m",
    key: null,
    messages: [{ role: "user", content: "y".repeat(3_600) }],
  });
  const one = source.finish();
  assertEquals(one.turns, 1);
  assert(one.inputTokens >= 1_000 && one.outputTokens >= 100 && one.estimated);
  assertEquals(one.peakContext, one.inputTokens);
  source.begin();
  assertEquals(source.finish().turns, 0);
});

Deno.test("evaluation: the report holds no key, and a leak stops the write", async () => {
  // Two reference runs make a small report to scan.
  const records = await runEvaluation({
    driver: (task) => referenceDriver(task),
    repeats: 1,
    modes: ["code"],
    tasks: [1, 2],
  });
  const verdict = judge(records, EVALUATION_TASKS);
  const context = {
    date: "2026-11-20",
    machine: "test",
    build: "test",
    provider: "scripted",
    model: "reference",
    repeats: 1,
  };
  const markdown = reportMarkdown(context, EVALUATION_TASKS.slice(0, 2), records, verdict);
  assertStringIncludes(markdown, "Code Mode evaluation, 2026-11-20");
  assertStringIncludes(markdown, "Code Mode stays off by default");
  const driver = new ScriptedDriver(() => ({ ok: true, text: "" }));
  assertFalse(leaksIn(markdown, driver) || leaksIn(reportJson(context, records, verdict), driver));
  const agentKey = `notorious_${"a".repeat(16)}_${"b".repeat(64)}`;
  assert(leaksIn(`a line with ${agentKey} in it`, driver));
  assertThrows(() => refuseLeak(`oops ${agentKey}`, driver));
  const secret = {
    ...driver,
    complete: driver.complete.bind(driver),
    leaks: (text: string) => text.includes("sk-secret"),
  };
  assertThrows(() => refuseLeak("the key sk-secret-123 leaked", secret));
});
