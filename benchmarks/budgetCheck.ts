/**
 * @module
 * Holds a benchmark's measurements to their budgets in `benchmarks/budgets.json`. The file is
 * read through the same schema `deno task budgets` checks it with (`tools/budgets.ts`), so a
 * benchmark and the budget check can never read a budget differently: its limit, and whether
 * a measurement must stay under it or above it.
 */
import { type Budget, meetsBudget, parseBudgets } from "../tools/budgets.ts";
import { isHostedRunner } from "../tools/hostedRunner.ts";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { printError, printLine } from "../tools/terminal.ts";

/**
 * One measurement to hold to the budget named `id`.
 */
export interface Measurement {
  readonly id: string;
  readonly value: number;
  /**
   * What to say when nothing was measured; by default, the id and "nothing was measured".
   */
  readonly unmeasured?: string;
}

/**
 * A line per budget missed: a measurement over (or under) its limit, one with nothing
 * measured, and one whose budget the file does not hold whole.
 */
export function missedBudgets(file: unknown, measurements: readonly Measurement[]): string[] {
  const { budgets } = parseBudgets(file);
  const byId = new Map<string, Budget>(budgets.map((budget) => [budget.id, budget]));
  return measurements.flatMap(({ id, value, unmeasured }) => {
    const budget = byId.get(id);
    if (budget === undefined) return [`${id} has no budget`];
    if (!Number.isFinite(value)) return [unmeasured ?? `${id}: nothing was measured`];
    if (meetsBudget(budget, value)) return [];
    return [`${id}: ${value} ${budget.unit} against ${budget.limit} ${budget.unit}`];
  });
}

/**
 * The parsed contents of `benchmarks/budgets.json`, for `missedBudgets` to read.
 */
export async function readBudgetsFile(): Promise<unknown> {
  return JSON.parse(await Deno.readTextFile(new URL("./budgets.json", import.meta.url)));
}

/**
 * The shape of the line `missedBudgets` writes for a measurement over (or under) its limit:
 * `id: 12.5 ms against 8 ms`. Only a reading in milliseconds or frames per second is a timing
 * reading. A figure in megabytes or percent, and every line that says something was not measured,
 * has no budget or went wrong, is never forgiven.
 */
const TIMING_LINE = /: -?[0-9.]+(?:e[+-]?[0-9]+)? (?:ms|fps) against -?[0-9.]+ (?:ms|fps)$/;

/**
 * Whether `miss` is a timing reading that missed its limit, the only kind of miss a hosted runner
 * reports and does not fail on (ADR-0658).
 */
export function isTimingMiss(miss: string): boolean {
  return TIMING_LINE.test(miss);
}

/**
 * Adds `lines` to the job summary GitHub shows for the run, when the run has one and may write
 * it. A run that may not is told on its own output already, so nothing is lost.
 */
function appendToJobSummary(lines: readonly string[]): void {
  try {
    const path = Deno.env.get("GITHUB_STEP_SUMMARY");
    if (path === undefined || path === "") return;
    const body = lines.map((line) => `- ${line}\n`).join("");
    Deno.writeTextFileSync(path, `### Budgets over their limit on a hosted runner\n\n${body}\n`, {
      append: true,
    });
  } catch (error) {
    fallbackWhenExpected(error, undefined, Deno.errors.NotCapable, Deno.errors.NotFound);
  }
}

/**
 * Prints each budget missed to standard error and marks the run failed when there is one. On a
 * hosted runner (`hosted`, by default read from `NOTORIOUS_HOSTED_RUNNER`, ADR-0658) a reading
 * over its limit is reported instead: a warning on standard output and a line in the job
 * summary, and the run is not failed, because shared runners are slower than the reference
 * Windows machine that gates timing (ADR-0336). A budget with no measurement, with no budget
 * line, or one the benchmark words itself still fails there.
 */
export function reportMisses(
  misses: readonly string[],
  hosted: boolean = isHostedRunner(),
): void {
  const reported = hosted ? misses.filter(isTimingMiss) : [];
  const failing = misses.filter((miss) => !reported.includes(miss));
  for (const miss of reported) printLine(`::warning::budget over on a hosted runner: ${miss}`);
  for (const miss of failing) printError(`budget missed: ${miss}`);
  if (reported.length > 0) appendToJobSummary(reported);
  if (failing.length > 0) Deno.exitCode = 1;
}

/**
 * Whether a run that asked to be `--enforce`d ends with code 1 after `reportMisses`: it does when
 * a miss was left failing, which on a hosted runner is any miss that is not a timing reading.
 */
export function enforcedFailure(
  misses: readonly string[],
  args: readonly string[],
  hosted: boolean = isHostedRunner(),
): boolean {
  if (!args.includes("--enforce")) return false;
  return misses.some((miss) => !(hosted && isTimingMiss(miss)));
}
