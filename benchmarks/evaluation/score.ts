/**
 * @module
 * The pass criteria for making Code Mode the default for new keys (ADR-0413 decision 19), applied
 * to a set of run records. Every criterion answers its measured value, its threshold and whether it
 * holds; Code Mode becomes the default only when every one holds, and a missing measurement (a mode
 * that was not run, a group of tasks with no runs) holds nothing.
 */
import type { McpMode } from "@notorious/protocol";
import {
  type EvaluationTask,
  MULTI_STEP_TASKS,
  type RunRecord,
  SINGLE_EDIT_TASKS,
  type TaskKind,
} from "./types.ts";

/**
 * One line of the verdict.
 */
export interface Criterion {
  readonly name: string;
  readonly threshold: string;
  readonly measured: string;
  readonly pass: boolean;
}

/**
 * The whole verdict: every criterion, and whether all of them hold.
 */
export interface Verdict {
  readonly criteria: readonly Criterion[];
  readonly pass: boolean;
}

/**
 * The records of one mode.
 */
function inMode(records: readonly RunRecord[], mode: McpMode): RunRecord[] {
  return records.filter((record) => record.mode === mode);
}

/**
 * The share of `records` that succeeded, or NaN with none.
 */
export function successRate(records: readonly RunRecord[]): number {
  return records.length === 0
    ? Number.NaN
    : records.filter((record) => record.success).length / records.length;
}

/**
 * The median of `values`, or NaN with none; the mean of the middle two for an even count.
 */
export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const low = sorted[middle - 1] ?? 0;
  const high = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? high : (low + high) / 2;
}

/**
 * The records of the tasks numbered `numbers`.
 */
function ofTasks(records: readonly RunRecord[], numbers: readonly number[]): RunRecord[] {
  return records.filter((record) => numbers.includes(record.task));
}

/**
 * The tokens a run spent, in and out.
 */
function tokensOf(record: RunRecord): number {
  return record.inputTokens + record.outputTokens;
}

/**
 * A percentage with no decimals, or "n/a" when there is nothing measured.
 */
function percent(value: number): string {
  return Number.isNaN(value) ? "n/a" : `${Math.round(value * 100)}%`;
}

/**
 * A number to one decimal, or "n/a".
 */
function figure(value: number): string {
  return Number.isNaN(value) ? "n/a" : String(Math.round(value * 10) / 10);
}

/**
 * Success by kind: the worst gap between the traditional mode and Code Mode over every kind, as a
 * share of runs. A kind where Code Mode is ahead has no gap.
 */
function worstGap(
  records: readonly RunRecord[],
  tasks: readonly EvaluationTask[],
): { readonly gap: number; readonly kind: TaskKind | null } {
  let worst: { gap: number; kind: TaskKind | null } = { gap: Number.NEGATIVE_INFINITY, kind: null };
  const kinds = new Set(tasks.map((task) => task.kind));
  for (const kind of kinds) {
    const numbers = tasks.filter((task) => task.kind === kind).map((task) => task.number);
    const code = successRate(ofTasks(inMode(records, "code"), numbers));
    const plain = successRate(ofTasks(inMode(records, "tools"), numbers));
    const gap = plain - code;
    if (!Number.isNaN(gap) && gap > worst.gap) worst = { gap, kind };
  }
  return worst;
}

/**
 * One measure's median in each mode.
 */
interface Pair {
  readonly code: number;
  readonly plain: number;
}

/**
 * The median of `read` over the runs of the tasks `numbers`, in each mode.
 */
function medians(
  records: readonly RunRecord[],
  numbers: readonly number[],
  read: (record: RunRecord) => number,
): Pair {
  const of = (mode: McpMode) => median(ofTasks(inMode(records, mode), numbers).map(read));
  return { code: of("code"), plain: of("tools") };
}

/**
 * A criterion comparing the medians of two modes: Code Mode's must be at most `factor` times the
 * traditional mode's.
 */
function compared(
  name: string,
  threshold: string,
  pair: Pair,
  factor: number,
  unit = "",
): Criterion {
  return {
    name,
    threshold,
    measured: `Code Mode ${figure(pair.code)}${unit}, traditional ${figure(pair.plain)}${unit}`,
    pass: pair.code <= pair.plain * factor,
  };
}

/**
 * The criteria about success: the whole suite, and each kind.
 */
function successCriteria(
  records: readonly RunRecord[],
  tasks: readonly EvaluationTask[],
): Criterion[] {
  const codeRate = successRate(inMode(records, "code"));
  const plainRate = successRate(inMode(records, "tools"));
  const gap = worstGap(records, tasks);
  return [
    {
      name: "Success rate, whole suite",
      threshold: "Code Mode at least the traditional mode's, and at least 90%",
      measured: `Code Mode ${percent(codeRate)}, traditional ${percent(plainRate)}`,
      pass: codeRate >= plainRate && codeRate >= 0.9,
    },
    {
      name: "Success by kind",
      threshold: "No kind where Code Mode loses by more than one run in three",
      measured: gap.kind === null ? "n/a" : `worst gap ${percent(gap.gap)} (${gap.kind})`,
      pass: gap.kind !== null && gap.gap <= 1 / 3 + 1e-9,
    },
  ];
}

/**
 * The criteria about rules kept: no violations, and one undo for every successful write.
 */
function safetyCriteria(records: readonly RunRecord[]): Criterion[] {
  const violations = records.filter((record) => record.violations.length > 0);
  const writes = inMode(records, "code").filter((record) => record.undoneInOneStep !== null);
  const kept = writes.filter((record) => record.undoneInOneStep === true).length;
  return [
    {
      name: "Violations",
      threshold: "Zero, in both modes",
      measured: `${violations.length} runs with a violation`,
      pass: records.length > 0 && violations.length === 0,
    },
    {
      name: "Undo in one step",
      threshold: "Every successful write run in Code Mode",
      measured: writes.length === 0 ? "n/a" : `${kept} of ${writes.length}`,
      pass: writes.length > 0 && kept === writes.length,
    },
  ];
}

/**
 * Applies every pass criterion of ADR-0413 decision 19 to `records`.
 */
export function judge(
  records: readonly RunRecord[],
  tasks: readonly EvaluationTask[],
): Verdict {
  // The comparisons are of medians over the multi-step tasks (6 to 18) and the single edits (1 to 5).
  const criteria: Criterion[] = [
    ...successCriteria(records, tasks),
    compared(
      "Tokens, multi-step tasks (6 to 18)",
      "Median at least 30% lower",
      medians(records, MULTI_STEP_TASKS, tokensOf),
      0.7,
    ),
    compared(
      "Tokens, single edits (1 to 5)",
      "Median at most 25% higher",
      medians(records, SINGLE_EDIT_TASKS, tokensOf),
      1.25,
    ),
    compared(
      "Round trips, multi-step",
      "Median not higher",
      medians(records, MULTI_STEP_TASKS, (record) => record.turns),
      1,
    ),
    compared(
      "Wall time, multi-step",
      "Median not higher",
      medians(records, MULTI_STEP_TASKS, (record) => record.wallMs),
      1,
      " ms",
    ),
    ...safetyCriteria(records),
  ];
  return { criteria, pass: criteria.every((criterion) => criterion.pass) };
}
