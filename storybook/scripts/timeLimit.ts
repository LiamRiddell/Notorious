/**
 * @module
 * The time limit of a picture run (ADR-0560). A heavy job ends at 15 minutes whatever it is doing, and
 * a differing picture costs about 8 seconds against 0.6 for a matching one, so the time a chunk takes
 * cannot be read from its picture count. `--time-limit=600` stops a run from starting a story after
 * 600 seconds and reports every story left as not reached, which fails the run: an unfinished compare
 * is never a pass, and the report says how many stories are left, so the next chunk can be smaller.
 */

/**
 * The phase a story is reported in when the run's time ran out before it was opened. It is not one
 * of the phases that mean a story passed, so the run fails.
 */
export const UNREACHED_PHASE = "not reached: time limit";

/**
 * The longest time limit a run may be given, in seconds: an hour, far past any job's cap.
 */
export const MAX_TIME_LIMIT_SECONDS = 3_600;

/**
 * Reads the seconds of `--time-limit=600`, or answers why they are not a limit: a whole number of
 * seconds from 1 to `MAX_TIME_LIMIT_SECONDS`, in plain digits.
 */
export function parseTimeLimit(text: string): number | string {
  if (!/^[0-9]{1,5}$/.test(text)) {
    return `the time limit ${JSON.stringify(text.slice(0, 20))} is not a whole number of seconds`;
  }
  const seconds = Number(text);
  if (seconds < 1 || seconds > MAX_TIME_LIMIT_SECONDS) {
    return `the time limit ${seconds} is not 1 to ${MAX_TIME_LIMIT_SECONDS} seconds`;
  }
  return seconds;
}

/**
 * The clock of a limited run: the moment it must stop opening stories and the reading of the time.
 * The reading is injected so a test can make time pass; it defaults to `performance.now()`, which
 * never goes back when the system clock is set.
 */
export interface RunClock {
  readonly deadline: number;
  readonly now: () => number;
}

/**
 * The clock of a run that starts now and may run `seconds`, or undefined when it has no limit.
 */
export function runClock(
  seconds: number | null,
  now: () => number = () => performance.now(),
): RunClock | undefined {
  return seconds === null ? undefined : { deadline: now() + seconds * 1_000, now };
}

/**
 * Whether the clock's time is up. A run with no clock never runs out.
 */
export function clockExpired(clock: RunClock | undefined): boolean {
  return clock !== undefined && clock.now() > clock.deadline;
}

/**
 * The line that says how many stories a limited run left unopened, or undefined when it reached all.
 */
export function unreachedLine(phases: readonly string[]): string | undefined {
  const left = phases.filter((phase) => phase === UNREACHED_PHASE).length;
  if (left === 0) return undefined;
  return `${left} pictures were not reached before the time limit; run them as a smaller chunk`;
}
