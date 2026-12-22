/**
 * @module
 * What a performance probe run says when a row misses its budget (#3097, ADR-0020). A run that
 * read `passes: false` used to end with code 0 unless `--enforce` was given, so a local run of one
 * part read green with a failing row in its report. Now the failing rows are named on the terminal
 * whatever the flags, and the run ends with code 1 by default; `--report-only` keeps the old
 * behavior for a run that only wants the readings, and `--enforce` stays as the explicit spelling
 * of the default, which CI uses.
 *
 * On a GitHub hosted runner (`NOTORIOUS_HOSTED_RUNNER=1`, ADR-0658) the budget rows are timing
 * readings from a shared machine that is slower than the reference Windows machine (ADR-0336), so
 * a failing row is named as a warning and does not fail the run. A hung stage, and a report that
 * did not pass without naming a row (a budget with no reading), still fail it.
 *
 * ```mermaid
 * flowchart LR
 *   Report[the report] --> Rows[failingRows: every row with passes false]
 *   Rows --> Print[print each id and case]
 *   Print --> Choice{passes?}
 *   Choice -->|no, and no --report-only| Exit1[exit 1]
 *   Choice -->|yes, or --report-only| Exit0[exit 0]
 * ```
 */
import { ArgumentError } from "../../packages/validation/errors.ts";
import { isHostedRunner } from "../../tools/hostedRunner.ts";
import { printError, printLine } from "../../tools/printing.ts";

/**
 * The flag that keeps a failing row from failing the run.
 */
export const REPORT_ONLY_FLAG = "--report-only";

/**
 * The deepest a report is walked.
 */
export const MAX_REPORT_DEPTH = 8;

/**
 * The most failing rows named on the terminal.
 */
export const MAX_NAMED_ROWS = 50;

/**
 * One row of a report that missed its budget: its budget id, and the case it was read in (the
 * scenario, the zoom or the board) when the row names one.
 */
export interface FailingRow {
  readonly id: string;
  readonly case: string | null;
}

/**
 * The case a row names, from the fields the probes use for it, or null.
 */
function caseOf(row: object): string | null {
  for (const field of ["scenario", "case", "zoom", "entry", "board", "story"]) {
    const value = Reflect.get(row, field);
    if (typeof value === "string" || typeof value === "number") return String(value).slice(0, 80);
  }
  return null;
}

/**
 * Every row of `report` with `passes: false`, in report order, found through objects and lists to
 * MAX_REPORT_DEPTH. The report is plain JSON read back, so nothing about its shape is trusted: a
 * row with no text id is named `unnamed`, and a report that is not an object has no rows.
 */
export function failingRows(report: unknown): FailingRow[] {
  const found: FailingRow[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (typeof value !== "object" || value === null || depth > MAX_REPORT_DEPTH) return;
    if (Reflect.get(value, "passes") === false) {
      const id = Reflect.get(value, "id");
      found.push({
        id: typeof id === "string" ? id.slice(0, 120) : "unnamed",
        case: caseOf(value),
      });
    }
    for (const child of Object.values(value)) walk(child, depth + 1);
  };
  walk(report, 0);
  return found;
}

/**
 * The lines that name the failing rows, one for each (at most MAX_NAMED_ROWS, then a count of the
 * rest), or none when nothing failed.
 */
export function failingLines(rows: readonly FailingRow[]): string[] {
  const named = rows.slice(0, MAX_NAMED_ROWS).map((row) =>
    `FAILED ${row.id}${row.case === null ? "" : ` (${row.case})`}`
  );
  const rest = rows.length - named.length;
  return rest > 0 ? [...named, `and ${rest} more failing rows`] : named;
}

/**
 * Whether the run ends with code 1: when it did not pass, or its report names a failing row
 * (`namedRows`), and `--report-only` was not given. Either alone is enough, so a row that reads
 * `passes: false` under a caller's `passes` of true, and a hung stage that names no row, both fail.
 * `--enforce` with `--report-only` is refused (`checkFlags`).
 *
 * On a hosted runner (`hosted`) the named rows do not fail the run: it fails only for a hung
 * stage (`stagesHeld` false) or a report that did not pass and names no row.
 */
export function failsTheRun(
  args: readonly string[],
  passes: boolean,
  namedRows: number = 0,
  stagesHeld: boolean = true,
  hosted: boolean = false,
): boolean {
  checkFlags(args);
  if (args.includes(REPORT_ONLY_FLAG)) return false;
  if (!hosted) return !passes || namedRows > 0;
  return !stagesHeld || (!passes && namedRows === 0);
}

/**
 * Refuses `--enforce` together with `--report-only` with an `ArgumentError`; the probe asks before
 * it measures anything, so the mistake costs no minutes.
 */
export function checkFlags(args: readonly string[]): void {
  if (args.includes(REPORT_ONLY_FLAG) && args.includes("--enforce")) {
    throw new ArgumentError({
      message: `--enforce and ${REPORT_ONLY_FLAG} cannot be used together`,
    });
  }
}

/**
 * Names every failing row of `result` on standard error (as a warning annotation on a hosted
 * runner), says so once more when the run did not pass, and answers whether the run ends with
 * code 1 (`failsTheRun`). `stagesHeld` is false when a stage hung.
 */
export function reportFailures(
  args: readonly string[],
  result: unknown,
  passes: boolean,
  stagesHeld: boolean = true,
  hosted: boolean = isHostedRunner(),
): boolean {
  const rows = failingRows(result);
  for (const line of failingLines(rows)) {
    if (hosted) printLine(`::warning::budget over on a hosted runner: ${line}`);
    else printError(line);
  }
  if (!passes) printError("A budget row failed or a stage hung; see the report above.");
  return failsTheRun(args, passes, rows.length, stagesHeld, hosted);
}
