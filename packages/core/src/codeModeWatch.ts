/**
 * @module
 * Tells the person that Code Mode stopped a script (ADR-0490, ADR-0319). Code Mode runs each script
 * in a child process that the loader kills at the wall time, and a child that ends on its own, runs
 * out of memory or sends what it may not is turned into a typed error. Neither needs anything from
 * the person, so each is a recovery: this hands it to the crash log, with the part `agent` and
 * safe facts only (the reason, the exit code, how long the run lasted), where the crash Details
 * show it in the catalog's words for its code, and which says first that their work is safe. A
 * script's text and an agent's name are never written.
 */
import { LimitExceededError, TimeoutError, UnexpectedError } from "@notorious/validation/errors";
import type { NotoriousError } from "@notorious/validation/errors";
import type { RunStopped } from "@notorious/mcp-code-mode";
import type { RunActivity } from "@notorious/mcp-gateway";
import type { CodeModeRunner } from "@notorious/mcp-gateway";
import type { CrashLog } from "./crashLog.ts";

/**
 * The typed error for a run Code Mode stopped: the kill at the wall time, or of a child ended as
 * wedged, is `codemode.killed`; Code Mode pausing itself after repeated failures is
 * `codemode.pausing`; a child that ended on its own is `codemode.isolate`. Its context holds numbers and fixed words.
 */
export function stoppedError(stopped: RunStopped): NotoriousError {
  // Safe facts only: fixed words and numbers, never a script, an agent's name or a vault's text.
  const context = {
    reason: stopped.reason,
    wallMs: Math.round(stopped.wallMs),
    ...(stopped.exitCode === undefined ? {} : { exitCode: stopped.exitCode }),
  };
  if (stopped.reason === "paused") {
    return new LimitExceededError({
      code: "codemode.pausing",
      message: "Code Mode paused starting scripts for a while after repeated failures",
      context,
    });
  }
  if (stopped.reason === "wall-time" || stopped.reason === "wedged") {
    return new TimeoutError({
      code: "codemode.killed",
      message: stopped.reason === "wedged"
        ? "Code Mode ended a script that held its isolate past its CPU time by ending its process"
        : "Code Mode ended a script at its wall time by ending its process",
      context,
    });
  }
  return new UnexpectedError({
    code: "codemode.isolate",
    message: "a Code Mode child process ended on its own",
    context,
  });
}

/**
 * The part of the app snapshot that tells whether Code Mode is paused (#3429).
 */
export interface CodeModeSnapshot {
  readonly codeModePaused: boolean;
  readonly codeModeRuns: readonly RunActivity[];
}

/**
 * What listening to Code Mode gives the core: whether Code Mode is paused now, a way to hear it
 * begin and end, and a way to stop listening.
 */
export interface CodeModeWatch {
  readonly paused: boolean;
  /**
   * The snapshot fields about Code Mode: the pause and the runs under way or lately ended (#3559).
   */
  snapshot(vault: string | null): CodeModeSnapshot;
  onChange(listener: () => void): void;
  stop(): void;
}

/**
 * Records every run `runner` stops in `crashLog`, until `stop` is called (each script Code Mode
 * stops is a crash the log keeps, in the person's words, ADR-0490), and follows its pause so the
 * page can show that Code Mode paused (#3429). With no crash log (a test) the stops are only
 * counted as heard.
 */
export function watchCodeMode(
  runner: CodeModeRunner,
  crashLog: Pick<CrashLog, "record"> | undefined,
): CodeModeWatch {
  // Two sources feed one set of listeners: a pause beginning or ending, and a run changing.
  const pause = new CodeModePause();
  const unwatch = runner.onStopped((stopped) => {
    void crashLog?.record(stoppedError(stopped), "none");
    pause.hear(stopped);
  });
  const told = new Set<() => void>();
  const unfollow = runner.activity.onChange(() => told.forEach((listener) => listener()));
  return {
    get paused() {
      return pause.paused;
    },
    snapshot: (vault) => ({
      codeModePaused: pause.paused,
      codeModeRuns: runner.activity.view(vault),
    }),
    onChange: (listener) => {
      told.add(listener);
      pause.onChange(listener);
    },
    stop: () => {
      unwatch();
      unfollow();
      told.clear();
      pause.close();
    },
  };
}

/**
 * Whether Code Mode has paused itself now (#3429, ADR-0319): set when a stop says the pause began
 * and for how long, cleared by itself when that time passes, and told to its listeners each time it
 * flips so the page's snapshot shows the calm notice while the pause lasts and drops it after. Only
 * a number of milliseconds is read from a stop, and it is held to a ceiling, so no stop can keep
 * the notice up for longer than Code Mode's own pause.
 */
export class CodeModePause {
  readonly #listeners = new Set<() => void>();
  readonly #ceilingMs: number;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * A pause whose notice never stays up past `ceilingMs`, Code Mode's own ceiling unless given.
   */
  constructor(ceilingMs: number = MAX_PAUSE_NOTICE_MS) {
    this.#ceilingMs = ceilingMs;
  }

  /**
   * Calls `listener` each time the pause begins or ends.
   */
  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  /**
   * Whether the pause is on now.
   */
  get paused(): boolean {
    return this.#timer !== undefined;
  }

  /**
   * Hears a stop: a `paused` one with a length begins (or extends) the pause; any other is ignored.
   */
  hear(
    stopped: {
      readonly reason: string;
      readonly pausedForMs?: unknown;
      readonly pauseScope?: unknown;
    },
  ): void {
    // Only a pause for everyone is told: one key paused leaves Code Mode running for the rest.
    if (stopped.reason !== "paused" || stopped.pauseScope !== "app") return;
    const length = stopped.pausedForMs;
    if (typeof length !== "number" || !Number.isFinite(length) || length <= 0) return;
    const wasPaused = this.paused;
    clearTimeout(this.#timer);
    const timer = setTimeout(() => this.#end(), Math.min(length, this.#ceilingMs));
    // The notice must not keep the process alive on its own.
    Deno.unrefTimer(timer);
    this.#timer = timer;
    if (!wasPaused) this.#told();
  }

  /**
   * Stops the timer when the core closes; nothing is told, since nobody is listening.
   */
  close(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #end(): void {
    this.#timer = undefined;
    this.#told();
  }

  #told(): void {
    for (const listener of this.#listeners) listener();
  }
}

/**
 * The longest the notice stays up for one pause, in milliseconds: a few times Code Mode's own pause.
 */
export const MAX_PAUSE_NOTICE_MS = 120_000;
