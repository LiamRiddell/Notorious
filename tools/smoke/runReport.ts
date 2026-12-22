/**
 * @module
 * The everyday run's record (#1379): each step's name, how long it took and whether it
 * finished, every problem a check found, and why the run stopped if it did. Each step is
 * printed as it ends, so a person watching sees where the run is, and the whole record is
 * written as `everydayRun.json` in the scratch folder. The run passes only when every step
 * finished and no check found a problem.
 *
 * ```mermaid
 * flowchart LR
 *   Step[step: name, action] --> Line[printed line] & Record[the record]
 *   Check[check: a problem or null] --> Record
 *   Stop[stopped: the error] --> Record
 *   Record --> Report[RunReport: passed, steps, problems]
 * ```
 */

/**
 * One step as it went.
 */
export interface StepRecord {
  /**
   * What the step does, in plain words.
   */
  readonly name: string;
  /**
   * How long it took, in milliseconds.
   */
  readonly ms: number;
  /**
   * True when it finished; false when it threw.
   */
  readonly finished: boolean;
}

/**
 * One step the run did not do, and why: a step that needs what the machine cannot give (a
 * PowerShell that does not start) is skipped and said so, never failed, and never counted as done.
 */
export interface SkippedStep {
  readonly name: string;
  readonly reason: string;
}

/**
 * The whole run's record.
 */
export interface RunReport {
  /**
   * True when every step finished and no check found a problem.
   */
  readonly passed: boolean;
  /**
   * The scratch folder the run used.
   */
  readonly scratch: string;
  /**
   * Every step, in order.
   */
  readonly steps: readonly StepRecord[];
  /**
   * Every step skipped for the machine, with its reason.
   */
  readonly skipped: readonly SkippedStep[];
  /**
   * Every problem found, and why the run stopped if it did.
   */
  readonly problems: readonly string[];
  /**
   * What the run read along the way, by name: what was left and what came back.
   */
  readonly readings: Readonly<Record<string, unknown>>;
}

/**
 * The words of an error, or of anything else thrown.
 */
export function errorWords(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/**
 * Records the steps and checks of one run, printing each step as it ends.
 */
export class StepRecorder {
  readonly #print: (line: string) => void;
  readonly #now: () => number;
  readonly #steps: StepRecord[] = [];
  readonly #skipped: SkippedStep[] = [];
  readonly #problems: string[] = [];
  readonly #readings = new Map<string, unknown>();

  constructor(print: (line: string) => void, now: () => number = () => performance.now()) {
    this.#print = print;
    this.#now = now;
  }

  /**
   * Runs `action` as the step `name`, records and prints how it went, and answers its value. An
   * error it throws is recorded and thrown on.
   */
  async step<Value>(name: string, action: () => Promise<Value>): Promise<Value> {
    const start = this.#now();
    try {
      const value = await action();
      this.#ended(name, start, true);
      return value;
    } catch (error) {
      // Recorded here and thrown on, so the run stops at the step that failed.
      this.#ended(name, start, false);
      throw error;
    }
  }

  /**
   * Records that the step `name` was not done, and why, and prints it.
   */
  skip(name: string, reason: string): void {
    this.#skipped.push({ name, reason });
    this.#print(`skipped  ${name}: ${reason}`);
  }

  /**
   * Records `problem`, when there is one.
   */
  check(problem: string | null): void {
    if (problem === null) return;
    this.#problems.push(problem);
    this.#print(`  problem: ${problem}`);
  }

  /**
   * Keeps `value` in the report as `name`.
   */
  keep(name: string, value: unknown): void {
    this.#readings.set(name, value);
  }

  /**
   * Records why the run stopped.
   */
  stopped(error: unknown): void {
    this.check(`the run stopped: ${errorWords(error)}`);
  }

  /**
   * The record so far.
   */
  report(scratch: string): RunReport {
    const finished = this.#steps.every((step) => step.finished);
    return {
      passed: finished && this.#problems.length === 0 && this.#steps.length > 0,
      scratch,
      steps: [...this.#steps],
      skipped: [...this.#skipped],
      problems: [...this.#problems],
      readings: Object.fromEntries(this.#readings),
    };
  }

  #ended(name: string, start: number, finished: boolean): void {
    const ms = Math.round(this.#now() - start);
    this.#steps.push({ name, ms, finished });
    this.#print(`${finished ? "ok" : "failed"}  ${name} (${ms} ms)`);
  }
}
