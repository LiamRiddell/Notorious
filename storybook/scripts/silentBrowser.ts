/**
 * @module
 * The watchdog of a story run on a hosted runner (#4008, ADR-0663). Vitest drives the stories in a
 * real browser and waits for each test's answer, so a page that goes silent without closing its
 * connection (a story that spins the page's one thread, a browser that stalls) leaves Vitest waiting
 * for ever: a run of 23 December 2026 printed nothing for 38 minutes until GitHub canceled the job.
 *
 * The watchdog listens to Vitest's own reporter hooks. When nothing has happened for `limitMs` (no
 * test has begun or finished, no story file has begun or ended) it ends the browsers this run
 * started (browserReady.ts, never the person's own), so Vitest sees the connection close, reports
 * the files that were running as lost, and the second try for lost files (storyRetry.ts) runs them
 * again. If Vitest has not finished `graceMs` after the browsers were ended, it names the files that
 * were running and ends the run with a failing exit, rather than waiting. It says in the job
 * summary that a browser went silent.
 *
 * The limit sits above the longest time Vitest itself gives one story (STORY_TIMEOUT_MS, 240
 * seconds): a story that is only slow is ended by Vitest at that limit and reports, which counts as
 * activity, so the watchdog never decides before Vitest has. All its clocks are given to it, so a
 * test drives it with a clock it moves by hand.
 */
import { loggedFallback } from "../../packages/validation/errorReports.ts";
import { printError } from "../../tools/printing.ts";
import { ownField } from "../../packages/validation/module.ts";
import { endOwnBrowsers } from "./browserReady.ts";
import { appendToJobSummary } from "./storyRetry.ts";

/**
 * How long a run may be silent before its browsers are ended, in milliseconds: five minutes. The
 * slowest story in the log of the hung job (dark, shard 5 of 6) took 22.7 seconds and the longest
 * gap between two finished tests was 10.7 seconds; the longest a story may take is Vitest's 240
 * seconds, which it ends itself, so the watchdog waits one more minute for Vitest to speak first.
 * It is well under the job's 45 minutes: a hang costs five minutes, not the rest of the job.
 */
export const SILENCE_LIMIT_MS = 300_000;

/**
 * How long Vitest has to finish once the browsers were ended, in milliseconds. It needs a moment to
 * see the connection close and to tear its server down; past this it is stuck.
 */
export const SILENCE_GRACE_MS = 30_000;

/**
 * The variable that may shorten the silence limit, in whole seconds, to prove the watchdog with a
 * real run in less time than the real limit (`deno task storybook:silent-proof`). It never lengthens
 * it: a value above the limit, or one that is not a whole number of seconds, is not used.
 */
export const SILENCE_LIMIT_VARIABLE = "NOTORIOUS_SILENCE_LIMIT_SECONDS";

/**
 * The least the limit may be shortened to, in seconds: under this a slow page start would be
 * taken for silence.
 */
export const LEAST_SILENCE_LIMIT_SECONDS = 10;

/**
 * The silence limit when the variable's text is `text`: the limit, or the shorter one the text asks
 * for, in milliseconds.
 */
export function silenceLimitMs(
  text: string | undefined,
  limitMs: number = SILENCE_LIMIT_MS,
): number {
  if (text === undefined || !/^[0-9]{1,6}$/.test(text)) return limitMs;
  const seconds = Number(text);
  if (seconds < LEAST_SILENCE_LIMIT_SECONDS || seconds * 1_000 > limitMs) return limitMs;
  return seconds * 1_000;
}

/**
 * How long a run may be silent, and how long Vitest has to finish once its browsers were ended.
 * `firstLimitMs` is the limit before anything has been heard, which holds the time a browser may
 * take to connect (Vitest waits for that itself).
 */
export interface SilenceSettings {
  readonly limitMs: number;
  readonly firstLimitMs: number;
  readonly graceMs: number;
}

/**
 * The settings of a run: the limit (shortened by the variable's text), and the first limit that adds
 * `connectMs`, the time Vitest gives a browser to connect.
 */
export function silenceSettings(connectMs: number, text: string | undefined): SilenceSettings {
  const limitMs = silenceLimitMs(text);
  return { limitMs, firstLimitMs: limitMs + connectMs, graceMs: SILENCE_GRACE_MS };
}

/**
 * The clock the watchdog runs on.
 */
export interface SilenceClock {
  /**
   * The time now, in milliseconds.
   */
  now(): number;
  /**
   * Calls `callback` after `milliseconds`; answers a handle for `cancel`.
   */
  after(milliseconds: number, callback: () => void): unknown;
  /**
   * Cancels a call `after` made.
   */
  cancel(handle: unknown): void;
}

/**
 * The platform's clock. A handle is a number of ours, so a value this did not issue is ignored by
 * `cancel`, whatever else is passed.
 */
export const REAL_CLOCK: SilenceClock = (() => {
  const live = new Map<number, ReturnType<typeof setTimeout>>();
  let issued = 0;
  return {
    now: () => Date.now(),
    after: (milliseconds, callback) => {
      const handle = ++issued;
      live.set(
        handle,
        setTimeout(() => {
          live.delete(handle);
          callback();
        }, milliseconds),
      );
      return handle;
    },
    cancel: (handle) => {
      if (typeof handle !== "number") return;
      const timer = live.get(handle);
      if (timer === undefined) return;
      live.delete(handle);
      clearTimeout(timer);
    },
  };
})();

/**
 * What the watchdog does when the run goes silent, so a test can watch it do so.
 */
export interface SilenceActions {
  /**
   * Ends the browsers this run started; answers how many.
   */
  endBrowsers(): Promise<number>;
  /**
   * Ends the run with `code`.
   */
  exit(code: number): void;
  /**
   * Says a line to the people reading the job's log.
   */
  say(line: string): void;
  /**
   * Adds lines to the job summary under `heading`.
   */
  summarize(lines: readonly string[], heading: string): void;
}

/**
 * What the watchdog does for real: ends this run's browsers, ends the process, prints to the log
 * and writes the job summary.
 */
export const REAL_ACTIONS: SilenceActions = {
  endBrowsers: () => endOwnBrowsers(),
  exit: (code) => Deno.exit(code),
  say: (line) => printError(line),
  summarize: (lines, heading) => appendToJobSummary(lines, heading),
};

/**
 * The heading of the job summary's note that a browser went silent.
 */
export const SILENT_HEADING = "A browser went silent";

/**
 * The words that name story files for a line, shortened to the path from `packages/`.
 */
function named(files: readonly string[]): string {
  if (files.length === 0) return "no story file was running";
  return files.map((file) => file.replace(/^.*\/packages\//, "packages/")).join(", ");
}

/**
 * The line that says a browser went silent: for how long, which story files were running, and how
 * many browsers were ended. What follows (the files run again, or the job fails) is said by the lines
 * of the second try.
 */
export function silentLine(seconds: number, files: readonly string[], ended: number): string {
  return `a browser went silent: nothing happened for ${seconds} seconds while these story files ran: ${
    named(files)
  }; ${ended} browser(s) this run started were ended`;
}

/**
 * The line that says Vitest did not finish after the browsers were ended, and the run ends.
 */
export function stuckLine(graceSeconds: number, files: readonly string[]): string {
  return `a browser went silent and Vitest did not finish ${graceSeconds} seconds after it was ended: the run ends here, failed. Story files that were running: ${
    named(files)
  }`;
}

/**
 * The line that says a browser went silent in the second try as well, so the job fails.
 */
export function silentAgainLine(files: readonly string[], theme: string): string {
  return `a browser went silent again when these story files ran a second time, so the job fails: ${
    named(files)
  } (${theme})`;
}

/**
 * The line that says Vitest's reporter hooks were never heard, so the watchdog could not have told
 * silence from a run that was going well.
 */
export function deafLine(): string {
  return "the watchdog heard nothing from Vitest's reporter hooks while story files ran, so it " +
    "cannot tell a silent browser from a slow one: check the hooks it listens to " +
    "(storybook/scripts/silentBrowser.ts) against the installed Vitest";
}

/**
 * Watches one Vitest run for silence. Tell it when anything happens (`activity`, `fileStarted`,
 * `fileEnded`); `stop` it when the run is over, which clears every timer it holds.
 */
export class SilenceWatch {
  readonly #settings: SilenceSettings;
  readonly #actions: SilenceActions;
  readonly #clock: SilenceClock;
  readonly #running = new Set<string>();
  #heard = false;
  #lastAt = 0;
  #timer: unknown = null;
  #graceTimer: unknown = null;
  #stopped = false;
  #silentFiles: readonly string[] | null = null;

  constructor(
    settings: SilenceSettings,
    actions: SilenceActions = REAL_ACTIONS,
    clock: SilenceClock = REAL_CLOCK,
  ) {
    this.#settings = settings;
    this.#actions = actions;
    this.#clock = clock;
  }

  /**
   * Starts the watch: from now, silence is counted.
   */
  start(): void {
    this.#lastAt = this.#clock.now();
    this.#arm(this.#settings.firstLimitMs);
  }

  /**
   * Something happened in the run: a test began or finished.
   */
  activity(): void {
    const first = !this.#heard;
    this.#heard = true;
    this.#lastAt = this.#clock.now();
    // The browser connected: the shorter limit counts from here, not the first limit's wait.
    if (first && this.#timer !== null && !this.#stopped && !this.wentSilent) {
      this.#clock.cancel(this.#timer);
      this.#arm(this.#settings.limitMs);
    }
  }

  /**
   * A story file began running.
   */
  fileStarted(file: string): void {
    this.#running.add(file);
    this.activity();
  }

  /**
   * A story file finished running.
   */
  fileEnded(file: string): void {
    this.#running.delete(file);
    this.activity();
  }

  /**
   * Whether Vitest's reporter hooks told the watch anything at all.
   */
  get heard(): boolean {
    return this.#heard;
  }

  /**
   * Whether the run went silent and its browsers were ended.
   */
  get wentSilent(): boolean {
    return this.#silentFiles !== null;
  }

  /**
   * The story files that were running when the run went silent, or none before it did.
   */
  get silentFiles(): readonly string[] {
    return this.#silentFiles ?? [];
  }

  /**
   * Ends the watch: no timer is left, and nothing more is done.
   */
  stop(): void {
    this.#stopped = true;
    this.#clock.cancel(this.#timer);
    this.#clock.cancel(this.#graceTimer);
    this.#timer = null;
    this.#graceTimer = null;
  }

  #arm(milliseconds: number): void {
    this.#timer = this.#clock.after(Math.max(1, milliseconds), () => this.#check());
  }

  #check(): void {
    if (this.#stopped) return;
    const limit = this.#heard ? this.#settings.limitMs : this.#settings.firstLimitMs;
    const quiet = this.#clock.now() - this.#lastAt;
    if (quiet < limit) return this.#arm(limit - quiet);
    void this.#goSilent(Math.round(quiet / 1_000));
  }

  async #goSilent(seconds: number): Promise<void> {
    const files = [...this.#running];
    this.#silentFiles = files;
    let ended = 0;
    try {
      ended = await this.#actions.endBrowsers();
    } catch (error) {
      // A browser that could not be ended is logged; the grace period below ends the run if Vitest
      // does not finish on its own.
      loggedFallback(error, undefined, "process");
    }
    const line = silentLine(seconds, files, ended);
    this.#actions.say(line);
    this.#actions.summarize([line], SILENT_HEADING);
    if (this.#stopped) return;
    this.#graceTimer = this.#clock.after(this.#settings.graceMs, () => this.#stuck(files));
  }

  #stuck(files: readonly string[]): void {
    if (this.#stopped) return;
    const line = stuckLine(Math.round(this.#settings.graceMs / 1_000), files);
    this.#actions.say(line);
    this.#actions.summarize([line], SILENT_HEADING);
    this.#actions.exit(1);
  }
}

/**
 * The file a Vitest test module is, as the path Vitest ran: its `moduleId`, or undefined for
 * anything that is not a module.
 */
export function moduleFile(testModule: unknown): string | undefined {
  const id = ownField(testModule, "moduleId");
  return typeof id === "string" ? id : undefined;
}

/**
 * The reporter that tells `watch` what Vitest does, in the shape Vitest's `reporters` option takes:
 * the hooks `onTestModuleStart`, `onTestModuleEnd`, `onTestCaseReady` and `onTestCaseResult`, which
 * Vitest 5 calls for every story file and every test as the page reports them (a test run that
 * listens for no hook would see only silence).
 */
export function silenceReporter(watch: SilenceWatch): Record<string, (...args: unknown[]) => void> {
  return {
    onTestModuleStart: (testModule) => {
      const file = moduleFile(testModule);
      if (file === undefined) watch.activity();
      else watch.fileStarted(file);
    },
    onTestModuleEnd: (testModule) => {
      const file = moduleFile(testModule);
      if (file === undefined) watch.activity();
      else watch.fileEnded(file);
    },
    onTestCaseReady: () => watch.activity(),
    onTestCaseResult: () => watch.activity(),
  };
}
