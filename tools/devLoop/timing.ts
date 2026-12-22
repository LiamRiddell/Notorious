/**
 * @module
 * The marks of one run of the dev loop, so the time from the owner's message to the updated page can
 * be read in parts instead of guessed (ADR-0638). A run writes one line of numbers to the loop's
 * local timing log: milliseconds since the run was claimed for each moment, and whether the session
 * was warm. The line holds no text from the owner and none from the repository, only names and
 * numbers, so it is safe to keep and to paste into a report.
 */
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * The moments of a run, in the order they usually happen.
 */
export const TIMING_MARKS = [
  "claimed",
  "snapshot",
  "spawned",
  "firstLine",
  "firstStep",
  "firstEdit",
  "lastEdit",
  "buildDone",
  "result",
  "gatesStart",
  "gatesDone",
  "formatDone",
  "lintDone",
  "checkStart",
  "checkDone",
  "fixed",
] as const;

/**
 * The name of a moment of a run.
 */
export type TimingMark = (typeof TIMING_MARKS)[number];

/**
 * One finished run's marks: milliseconds since the run was claimed, in the order they happened.
 */
export interface TimingRecord {
  readonly version: 1;
  /**
   * When the run was claimed, in milliseconds since 1970, so another process's clock can be read
   * against the marks.
   */
  readonly startedAt: number;
  readonly warm: boolean;
  readonly speculative: boolean;
  readonly marks: ReadonlyArray<readonly [TimingMark, number]>;
}

/**
 * Collects the marks of one run. The clocks are injected so a test can drive them.
 */
export class RunTimer {
  readonly #marks: Array<readonly [TimingMark, number]> = [];
  readonly #startedPerf: number;
  readonly #startedWall: number;
  readonly #perf: () => number;
  warm = false;
  speculative = false;

  /**
   * Starts the clock now.
   */
  constructor(perf: () => number = () => performance.now(), wall: () => number = Date.now) {
    this.#perf = perf;
    this.#startedPerf = perf();
    this.#startedWall = wall();
  }

  /**
   * Marks `name` as happening now. A mark already taken is not taken again when `once` is set, so
   * the first line or the first edit of a run keeps its first time.
   */
  mark(name: TimingMark, once = false): void {
    if (once && this.#marks.some(([taken]) => taken === name)) return;
    this.#marks.push([name, Math.round(this.#perf() - this.#startedPerf)]);
  }

  /**
   * Marks `name` at a wall clock time that came from another process, such as the build status the
   * page watcher wrote. A time before the run started is counted as the start.
   */
  markAt(name: TimingMark, wallMilliseconds: number): void {
    this.#marks.push([name, Math.max(0, Math.round(wallMilliseconds - this.#startedWall))]);
  }

  /**
   * The marks so far, as a record.
   */
  record(): TimingRecord {
    return {
      version: 1,
      startedAt: this.#startedWall,
      warm: this.warm,
      speculative: this.speculative,
      marks: [...this.#marks],
    };
  }
}

/**
 * Appends `record` to the timing log at `path` as one line of JSON. A failure to write is logged and
 * never stops the run.
 */
export async function appendTiming(path: string, record: TimingRecord): Promise<void> {
  try {
    await Deno.writeTextFile(path, `${JSON.stringify(record)}\n`, { append: true });
  } catch (error) {
    loggedFallback(error, undefined, "process");
  }
}

/**
 * The gaps between the marks of `record`, as `name: milliseconds` lines for a report; the first
 * line is the time from the claim to the first mark.
 */
export function timingGaps(record: TimingRecord): string[] {
  let previous = 0;
  return record.marks.map(([name, at]) => {
    const line = `${name}: +${at - previous} ms (at ${at} ms)`;
    previous = at;
    return line;
  });
}

/**
 * The mark for each light gate, by the gate's name.
 */
const GATE_MARKS: ReadonlyMap<string, TimingMark> = new Map([
  ["format", "formatDone"],
  ["lint", "lintDone"],
  ["type check", "checkDone"],
]);

/**
 * Marks the moment each light gate finished, so a slow run can be read as format, lint or type check
 * instead of one lump. A gate with no finishing time (a stand-in runner) leaves no mark.
 */
export function markGates(
  timer: RunTimer,
  results: ReadonlyArray<
    { readonly name: string; readonly finishedAt?: number; readonly startedAt?: number }
  >,
): void {
  for (const gate of results) {
    const mark = GATE_MARKS.get(gate.name);
    if (mark !== undefined && gate.finishedAt !== undefined) timer.markAt(mark, gate.finishedAt);
    // The type check is the slow one, so its start is kept too: a gap before it is a wait, not work.
    if (gate.name === "type check" && gate.startedAt !== undefined) {
      timer.markAt("checkStart", gate.startedAt);
    }
  }
}
