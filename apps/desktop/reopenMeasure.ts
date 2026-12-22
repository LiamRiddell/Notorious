/**
 * @module
 * How long the window takes to come back from the tray (#1225): the measuring run (`--measure`)
 * hides its window as the close button does, shows it as the tray's Open, a click on the icon and
 * a second start do, and times the show to the page's next animation frame. It also asks the
 * page for the moment it started before and after, so a page that loaded again (a new web view,
 * or a reload) is reported rather than timed as a quick return. `tools/measureBudgets.ts` holds
 * the time to `app.reopen.first-frame` in benchmarks/budgets.json.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Measuring run
 *   participant Window as Shell window
 *   participant Page
 *   Run->>Page: when did you start?
 *   Run->>Window: hide()
 *   Run->>Window: show(), the clock starts
 *   Run->>Page: next animation frame
 *   Page-->>Run: drawn, the clock stops
 *   Run->>Page: when did you start? (the same answer: the page was kept)
 * ```
 */
import { scriptValue, type ShellWindow } from "@notorious/shell";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The part of a window the measurement uses.
 */
export type ReopenWindow = Pick<ShellWindow, "evaluate" | "hide" | "show">;

/**
 * What the measurement found. Both are null when the page could not be asked.
 */
export interface ReopenMeasurement {
  /**
   * From `show()` to the page's next animation frame, in milliseconds.
   */
  readonly reopenFirstFrameMs: number | null;
  /**
   * Whether the page shown is the one that was hidden: false when it started again.
   */
  readonly reopenKeptPage: boolean | null;
}

/**
 * Asks the page when it started: the same number for as long as the page lives.
 */
export const PAGE_START_SCRIPT = "performance.timeOrigin";

/**
 * Settles at the page's next animation frame.
 */
export const NEXT_FRAME_SCRIPT = "new Promise((done) => requestAnimationFrame(() => done(1)))";

/**
 * How long the window stays hidden before it is shown again, so the web view has stopped
 * drawing as it does behind the tray.
 */
export const HIDDEN_FOR_MS = 1_000;

/**
 * The clock and the wait the measurement uses; tests give their own.
 */
export interface ReopenClock {
  readonly now: () => number;
  readonly wait: (milliseconds: number) => Promise<void>;
}

const REAL_CLOCK: ReopenClock = {
  now: () => performance.now(),
  wait: (milliseconds) => new Promise((done) => setTimeout(done, milliseconds)),
};

/**
 * Hides the window, shows it again and times the show to the page's next frame. Never throws:
 * a page that cannot be asked reads as nothing measured.
 */
export async function measureReopen(
  window: ReopenWindow,
  clock: ReopenClock = REAL_CLOCK,
): Promise<ReopenMeasurement> {
  try {
    const before = pageStart(await window.evaluate(PAGE_START_SCRIPT));
    window.hide();
    await clock.wait(HIDDEN_FOR_MS);
    const start = clock.now();
    window.show();
    await window.evaluate(NEXT_FRAME_SCRIPT);
    const drawn = clock.now() - start;
    const after = pageStart(await window.evaluate(PAGE_START_SCRIPT));
    return {
      reopenFirstFrameMs: Number.isFinite(drawn) && drawn >= 0 ? Math.round(drawn) : null,
      reopenKeptPage: before === null || after === null ? null : before === after,
    };
  } catch (error) {
    // A window that closed or a page that went away while it was measured measures nothing;
    // why is logged.
    logError(UnexpectedError.from(error, "shell"));
    return { reopenFirstFrameMs: null, reopenKeptPage: null };
  }
}

/**
 * The page's start time from an answer of `evaluate`, or null when it is not a finite number.
 */
export function pageStart(answer: unknown): number | null {
  const value = scriptValue(answer);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
