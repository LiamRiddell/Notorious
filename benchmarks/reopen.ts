/**
 * @module
 * The reopen benchmark (#1225, docs/architecture/desktop-shell.md): holds the built app's
 * measuring run to `app.reopen.first-frame`. The app measures itself (`apps/desktop/window.ts
 * --measure`, `apps/desktop/reopenMeasure.ts`): it hides its window as the close button does,
 * shows it as the tray does, and times the show to the page's next frame. This reads the line it
 * printed, so the desktop workflow, or anyone with a build, can check it with
 * `deno task benchmark:reopen measure.json`. A page that started again counts as a miss whatever
 * the time, since the window must come back as it was left.
 */
import { boolean, checkJson, fieldsOf, nullable, number, optional } from "@notorious/validation";
import { printLine } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";

/**
 * The budget the reopen is held to.
 */
export const REOPEN_BUDGET = "app.reopen.first-frame";

/**
 * The longest output read, far past the one line a measuring run prints.
 */
export const MAX_OUTPUT = 64 * 1024;

/**
 * The fields of the measuring run's line this benchmark reads; the others are not its concern.
 */
const REOPEN_LINE = fieldsOf({
  reopenFirstFrameMs: optional(nullable(number({ min: 0, max: 3_600_000 }))),
  reopenKeptPage: optional(nullable(boolean())),
});

/**
 * The lines to report for one measuring run's output: the budget missed or not measured, and a
 * page that started again. The measurement is the last line that reads as one.
 */
export function reopenMisses(budgets: unknown, output: string): string[] {
  const lines = output.slice(-MAX_OUTPUT).split(/\r?\n/).filter((line) => line.trim() !== "");
  const read = lines.map((line) => checkJson(REOPEN_LINE, line)).findLast((result) => result.ok);
  if (read === undefined || !read.ok) return ["the measuring run printed no measurement"];
  const { reopenFirstFrameMs, reopenKeptPage } = read.value;
  const misses = missedBudgets(budgets, [{
    id: REOPEN_BUDGET,
    value: reopenFirstFrameMs ?? Number.NaN,
    unmeasured: `${REOPEN_BUDGET}: the window's return from the tray was not measured`,
  }]);
  if (reopenKeptPage === false) {
    misses.push(`${REOPEN_BUDGET}: the page started again instead of coming back as it was left`);
  }
  return misses;
}

if (import.meta.main) {
  const path = Deno.args[0] ?? "measure.json";
  const misses = reopenMisses(await readBudgetsFile(), await Deno.readTextFile(path));
  reportMisses(misses);
  if (misses.length === 0) printLine(`${REOPEN_BUDGET}: within its budget (${path})`);
}
