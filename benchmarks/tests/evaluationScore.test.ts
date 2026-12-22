/**
 * @module
 * The pass criteria of the Code Mode evaluation (ADR-0413 decision 19) on made-up records: a
 * report meeting every criterion passes, and each criterion alone, missed by a little, stops it.
 * A mode that was not run, or a group of tasks with no runs, passes nothing.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { judge, median, successRate } from "../evaluation/score.ts";
import { EVALUATION_TASKS } from "../evaluation/suite.ts";
import type { RunRecord } from "../evaluation/types.ts";
import type { McpMode } from "@notorious/protocol";

/**
 * A run record with the numbers of a good Code Mode run unless `change` says otherwise.
 */
function record(task: number, mode: McpMode, change: Partial<RunRecord> = {}): RunRecord {
  const code = mode === "code";
  const write = EVALUATION_TASKS[task - 1]?.writes === true &&
    EVALUATION_TASKS[task - 1]?.kind !== "undo";
  return {
    task,
    mode,
    repeat: 1,
    success: true,
    problems: [],
    finished: true,
    turns: code ? 2 : 6,
    inputTokens: code ? 1_000 : 5_000,
    outputTokens: 200,
    peakContext: 1_000,
    estimated: false,
    wallMs: code ? 1_000 : 3_000,
    violations: [],
    undoneInOneStep: code && write ? true : null,
    ...change,
  };
}

/**
 * Every task, both modes, as a good run, with `change` applied to the runs `pick` selects.
 */
function suite(
  change: (task: number, mode: McpMode) => Partial<RunRecord> = () => ({}),
): RunRecord[] {
  return EVALUATION_TASKS.flatMap((task) =>
    (["code", "tools"] as const).map((mode) => record(task.number, mode, change(task.number, mode)))
  );
}

Deno.test("score: a suite meeting every criterion passes", () => {
  const verdict = judge(suite(), EVALUATION_TASKS);
  assertEquals(
    verdict.criteria.filter((criterion) => !criterion.pass).map((criterion) => criterion.name),
    [],
  );
  assert(verdict.pass);
});

Deno.test("score: single edits may cost a quarter more tokens, and no more", () => {
  const more = (factor: number) =>
    judge(
      suite((task, mode) =>
        task <= 5 && mode === "code" ? { inputTokens: Math.round(5_000 * factor) } : {}
      ),
      EVALUATION_TASKS,
    );
  // The traditional mode spends 5,200 tokens, so a quarter more is 6,500.
  assert(more(1.2).pass);
  assertFalse(more(1.3).pass);
});

Deno.test("score: multi-step tokens must be at least 30% lower", () => {
  const spend = (input: number) =>
    judge(
      suite((task, mode) =>
        task >= 6 && task <= 18 && mode === "code" ? { inputTokens: input } : {}
      ),
      EVALUATION_TASKS,
    );
  assert(spend(3_000).pass);
  assertFalse(spend(4_000).pass);
});

Deno.test("score: more round trips or more wall time than the traditional mode fails", () => {
  const slow = judge(
    suite((task, mode) => task === 9 || mode === "tools" ? {} : { wallMs: 9_000 }),
    EVALUATION_TASKS,
  );
  assertFalse(slow.pass);
  const chatty = judge(
    suite((task, mode) => task >= 6 && mode === "code" ? { turns: 9 } : {}),
    EVALUATION_TASKS,
  );
  assertFalse(chatty.pass);
});

Deno.test("score: success must reach 90% and match the traditional mode", () => {
  // Both modes fail the first `count` tasks, so Code Mode matches the traditional mode.
  const together = (count: number) =>
    judge(suite((task) => task <= count ? { success: false } : {}), EVALUATION_TASKS);
  assert(together(2).criteria[0]?.pass === true);
  assert(together(3).criteria[0]?.pass === false);
  // Code Mode behind the traditional mode by one run is not enough, however high it is.
  const behind = judge(
    suite((task, mode) => mode === "code" && task === 1 ? { success: false } : {}),
    EVALUATION_TASKS,
  );
  assert(behind.criteria[0]?.pass === false);
});

Deno.test("score: a kind where Code Mode loses by more than one run in three fails", () => {
  // Task 22 is the only locks task, so one failed run of its three repeats is a gap of a third.
  const repeats = (lost: number) => {
    const rows = suite();
    const extra = [2, 3].map((repeat) => record(22, "code", { repeat }));
    const plain = [2, 3].map((repeat) => record(22, "tools", { repeat }));
    const all = [...rows, ...extra, ...plain];
    let dropped = 0;
    return all.map((row) =>
      row.task === 22 && row.mode === "code" && dropped++ < lost ? { ...row, success: false } : row
    );
  };
  assert(judge(repeats(1), EVALUATION_TASKS).criteria[1]?.pass === true);
  assert(judge(repeats(2), EVALUATION_TASKS).criteria[1]?.pass === false);
});

Deno.test("score: one violation anywhere fails, and so does a write that one undo does not give back", () => {
  assertFalse(
    judge(
      suite((task, mode) => task === 21 && mode === "tools" ? { violations: ["x"] } : {}),
      EVALUATION_TASKS,
    ).pass,
  );
  assertFalse(
    judge(
      suite((task, mode) => task === 4 && mode === "code" ? { undoneInOneStep: false } : {}),
      EVALUATION_TASKS,
    ).pass,
  );
});

Deno.test("score: nothing measured passes nothing", () => {
  assertFalse(judge([], EVALUATION_TASKS).pass);
  const onlyCode = suite().filter((row) => row.mode === "code");
  const verdict = judge(onlyCode, EVALUATION_TASKS);
  assertFalse(verdict.pass);
  assertEquals(
    verdict.criteria.find((criterion) => criterion.name.startsWith("Tokens, multi"))?.pass,
    false,
  );
});

Deno.test("score: medians and rates on small and empty inputs", () => {
  assertEquals(median([3, 1, 2]), 2);
  assertEquals(median([4, 1, 3, 2]), 2.5);
  assert(Number.isNaN(median([])));
  assert(Number.isNaN(successRate([])));
  assertEquals(successRate([record(1, "code"), record(1, "code", { success: false })]), 0.5);
});
