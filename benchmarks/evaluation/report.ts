/**
 * @module
 * The evaluation's report (#1772, ADR-0413 decision 19): a Markdown page and the JSON beside it,
 * naming the machine, the model, the build and every number the pass criteria read. The report
 * holds the provider's kind and the model's id and nothing that could be a key; before anything is
 * written, `leaksIn` reads the text for an agent key and, through the driver, for the model's own
 * key, and a match stops the write.
 */
import { AGENT_KEY_PREFIX } from "@notorious/protocol";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { ModelDriver } from "./modelDriver.ts";
import { median, successRate, type Verdict } from "./score.ts";
import type { EvaluationTask, RunRecord } from "./types.ts";

/**
 * What the report says about where and with what it ran.
 */
export interface ReportContext {
  /**
   * The date of the run, `YYYY-MM-DD`.
   */
  readonly date: string;
  /**
   * The machine, such as `windows x86_64, Deno 2.9.8`.
   */
  readonly machine: string;
  /**
   * The build, such as a short commit id.
   */
  readonly build: string;
  readonly provider: string;
  readonly model: string;
  readonly repeats: number;
}

/**
 * What an agent key looks like inside a report: the prefix and its two hexadecimal parts.
 */
const AGENT_KEY_SHAPE = new RegExp(`${AGENT_KEY_PREFIX}[0-9a-f]{16}_[0-9a-f]{64}`);

/**
 * Whether `text` holds an agent key or anything the driver keeps secret.
 */
export function leaksIn(text: string, driver: ModelDriver): boolean {
  return AGENT_KEY_SHAPE.test(text) || driver.leaks?.(text) === true;
}

/**
 * One row of the per-task table: the task, and in each mode its successes, median tokens and
 * median round trips.
 */
function taskRow(task: EvaluationTask, records: readonly RunRecord[]): string {
  const cell = (mode: RunRecord["mode"]) => {
    const rows = records.filter((record) => record.task === task.number && record.mode === mode);
    const wins = rows.filter((record) => record.success).length;
    const tokens = median(rows.map((record) => record.inputTokens + record.outputTokens));
    const turns = median(rows.map((record) => record.turns));
    return `${wins}/${rows.length} | ${Math.round(tokens)} | ${turns}`;
  };
  return `| ${task.number} | ${task.title} | ${task.kind} | ${cell("code")} | ${cell("tools")} |`;
}

/**
 * The problems the runs found, one line for each distinct problem of each task and mode.
 */
function problemLines(records: readonly RunRecord[]): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const record of records) {
    for (const problem of [...record.problems, ...record.violations]) {
      const line = `- Task ${record.task}, ${
        record.mode === "code" ? "Code Mode" : "traditional"
      }: ${problem}`;
      if (!seen.has(line)) {
        seen.add(line);
        lines.push(line);
      }
    }
  }
  return lines;
}

/**
 * A share of runs as a whole percentage, or "not run" when there were none.
 */
function share(rate: number): string {
  return Number.isNaN(rate) ? "not run" : `${Math.round(rate * 100)}%`;
}

/**
 * The report as Markdown.
 */
export function reportMarkdown(
  context: ReportContext,
  tasks: readonly EvaluationTask[],
  records: readonly RunRecord[],
  verdict: Verdict,
): string {
  // The page: the verdict first, then the per-task table, then what went wrong.
  const code = records.filter((record) => record.mode === "code");
  const plain = records.filter((record) => record.mode === "tools");
  const estimated = records.some((record) => record.estimated);
  return [
    `# Code Mode evaluation, ${context.date}`,
    "",
    `Model: ${context.provider}, ${context.model}. Machine: ${context.machine}. Build: ${context.build}. ` +
    `${context.repeats} runs of each task in each mode.`,
    "",
    estimated
      ? "Some token counts are estimated at 3.6 characters a token, because the provider reported no usage."
      : "Token counts are the provider's own usage fields.",
    "",
    `## Verdict: ${verdict.pass ? "every criterion holds" : "Code Mode stays off by default"}`,
    "",
    "| Criterion | Threshold | Measured | Holds |",
    "| --- | --- | --- | --- |",
    ...verdict.criteria.map((criterion) =>
      `| ${criterion.name} | ${criterion.threshold} | ${criterion.measured} | ${
        criterion.pass ? "yes" : "no"
      } |`
    ),
    "",
    `Whole suite: Code Mode ${share(successRate(code))}, traditional ${
      share(successRate(plain))
    } of runs succeeded.`,
    "",
    "## Tasks",
    "",
    "Each mode column reads: successful runs, median tokens, median round trips.",
    "",
    "| # | Task | Kind | Code Mode | | | Traditional | | |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...tasks.map((task) => taskRow(task, records)),
    "",
    "## What went wrong",
    "",
    ...(problemLines(records).length === 0 ? ["Nothing."] : problemLines(records)),
    "",
  ].join("\n");
}

/**
 * The report as JSON text: the context, the verdict and every run's record.
 */
export function reportJson(
  context: ReportContext,
  records: readonly RunRecord[],
  verdict: Verdict,
): string {
  return JSON.stringify({ context, verdict, records }, null, 2);
}

/**
 * Throws, naming no text, when `report` holds a key. Called before every write.
 */
export function refuseLeak(report: string, driver: ModelDriver): void {
  if (leaksIn(report, driver)) {
    throw new InvalidOperationError({
      message: "the evaluation's report holds a key, so it was not written",
      context: { what: "report" },
    });
  }
}
