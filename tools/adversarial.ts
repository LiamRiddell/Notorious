/**
 * @module
 * The shared kit of hostile inputs (docs/architecture/engineering.md, "Adversarial tests,
 * always"). Tests import it as `#test-kit`; the boundary check allows that only from a
 * `tests/` folder, so it never reaches shipped code.
 */
import { assert } from "@std/assert";
import { isHostedRunner } from "./hostedRunner.ts";
import { printLine } from "./printing.ts";
import {
  ArgumentOutOfRangeError,
  InvalidOperationError,
  NotFoundError,
  TimeoutError,
} from "@notorious/validation/errors";

/**
 * Words that name inherited properties: wherever text a person typed reaches a lookup.
 */
export const PROTOTYPE_WORDS: readonly string[] = [
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "__defineGetter__",
  "__lookupSetter__",
  "isPrototypeOf",
];

/**
 * Numbers at the edges: zero, negative zero, the safe-integer limit and the non-finite values.
 */
export const NUMERIC_EDGES: readonly number[] = [
  0,
  -0,
  -1,
  0.5,
  1e-324,
  Number.MIN_VALUE,
  Number.MAX_SAFE_INTEGER,
  Number.MAX_SAFE_INTEGER + 1,
  -Number.MAX_SAFE_INTEGER,
  Number.MAX_VALUE,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  Number.NaN,
];

/**
 * Text that looks like one thing and is another, or that is shaped like markup or script.
 */
export const TEXT_EDGES: readonly string[] = [
  "",
  " ",
  "\t\r\n",
  "a\u200Bb",
  "\u202Eevil.txt",
  "\u0430dmin",
  "\uFEFFbom",
  "\u0000nul",
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "${constructor}",
  "{{7*7}}",
  "'; DROP TABLE blocks; --",
  "\uD800",
  "x".repeat(100_000),
];

/**
 * Paths that try to leave the folder they are given.
 */
export const PATH_ESCAPES: readonly string[] = [
  "..",
  "../outside",
  "../../etc/passwd",
  "a/../../outside",
  "/etc/passwd",
  "C:\\Windows\\system.ini",
  "\\\\server\\share",
  "a\u0000b",
  "%2e%2e/outside",
  "./././../outside",
];

/**
 * Values of every JavaScript type, for anything that reads untrusted structured data.
 */
export const VALUE_EDGES: readonly unknown[] = [
  undefined,
  null,
  true,
  0,
  "",
  "text",
  [],
  [1, 2],
  {},
  Object.create(null),
  new Date(0),
  new Map(),
  () => 1,
  Symbol("s"),
  10n,
  JSON.parse('{"__proto__": {"polluted": true}}'),
];

/**
 * Snapshot of Object.prototype's own keys, to prove a test left it unchanged.
 */
export function prototypeKeys(): string[] {
  return Reflect.ownKeys(Object.prototype).map(String).sort();
}

/**
 * Throws when `Object.prototype` gained or lost a key while `run` executed.
 */
export async function expectPrototypeUntouched(run: () => unknown): Promise<void> {
  const before = prototypeKeys().join(",");
  await run();
  const after = prototypeKeys().join(",");
  if (before !== after) {
    throw new InvalidOperationError({ message: `Object.prototype changed: ${after}` });
  }
  if (Object.hasOwn(Object.prototype, "polluted")) {
    throw new InvalidOperationError({ message: "Object.prototype was polluted" });
  }
}

/**
 * `value`, or a thrown error naming `what` when it is null or undefined: for a test that reads a
 * value it has just made, such as the id of a new entry or the first of a list, without a type
 * assertion.
 */
export function present<Value>(value: Value | null | undefined, what = "value"): Value {
  if (value === null || value === undefined) {
    throw new NotFoundError({ message: `${what} is missing` });
  }
  return value;
}

/**
 * How long `eventually` waits, by default, before it takes a wait for a hang.
 */
export const EVENTUALLY_LIMIT_MS = 60_000;

/**
 * What `eventually` treats as "not yet".
 */
type NotYet = null | undefined | false;

/**
 * Throws unless `value` is a positive, finite number of milliseconds, so a typo never turns a
 * wait into one that ends at once or never.
 */
function checkMilliseconds(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new ArgumentOutOfRangeError({
      message: `${name} must be a positive number of milliseconds, not ${value}`,
    });
  }
}

/**
 * Asks `check` again, `pauseMs` apart, until it answers something other than null, undefined or
 * false, and answers that. A test waits for what it needs to see rather than for a guess at how
 * long a busy machine takes (#1223): it goes on as soon as the thing has happened, however fast
 * or slow the machine is. Only after `limitMs` does it fail, naming `what`, so a hang is still a
 * failure and never a stuck run. A `check` that throws fails the wait at once. Zero and empty
 * text are answers.
 */
export async function eventually<Value>(
  check: () => Value | NotYet | Promise<Value | NotYet>,
  what: string,
  limitMs: number = EVENTUALLY_LIMIT_MS,
  pauseMs: number = 10,
): Promise<Value> {
  checkMilliseconds("limitMs", limitMs);
  checkMilliseconds("pauseMs", pauseMs);
  const end = performance.now() + limitMs;
  while (true) {
    const found = await check();
    if (found !== null && found !== undefined && found !== false) return found;
    if (performance.now() >= end) {
      throw new TimeoutError({ message: `${what} did not happen within ${limitMs} ms` });
    }
    await new Promise((done) => setTimeout(done, pauseMs));
  }
}

/**
 * What `run` handed to the platform's `reportError`, which the page's watchdog hears (ADR-0326):
 * each report is caught while `run` runs, so none ends the test as an uncaught error, and a test
 * can say that a failure it recovered from was reported, not dropped.
 */
export async function reportsOf(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: Event) => {
    event.preventDefault();
    heard.push(event instanceof ErrorEvent ? event.error : event);
  };
  globalThis.addEventListener("error", listener);
  try {
    await run();
  } finally {
    globalThis.removeEventListener("error", listener);
  }
  return heard;
}

/**
 * The reasons of the promises left rejected with no handler while `run` ran, which the page's
 * watchdog hears as an unhandled rejection: each is caught here, so none ends the test as an
 * uncaught error, and a test can say that a failure that is not the expected one was thrown on.
 *
 * The runtime tells an unhandled rejection in its own turn of the event loop, after the timers of
 * that turn have run, so a single timer is not enough: when the machine stalls between the timer
 * being set and the loop's next turn the timer is already due, runs first and removes the listener
 * before the rejection is told, and the runtime reports it as uncaught. Two timers one after the
 * other hold the listener through a turn that follows a full one.
 */
export async function unhandledRejectionsOf(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: PromiseRejectionEvent) => {
    event.preventDefault();
    heard.push(event.reason);
  };
  globalThis.addEventListener("unhandledrejection", listener);
  try {
    await run();
    for (let turn = 0; turn < 2; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.removeEventListener("unhandledrejection", listener);
  }
  return heard;
}

/**
 * What the calibration loop of `loadScale` takes on a quiet machine, in milliseconds.
 */
const CALIBRATION_QUIET_MS = 2;

/**
 * One pass of the calibration loop: builds and walks a map of 20,000 entries, the kind of work the
 * timing tests guard, so a machine that is loaded or slow stretches this pass as it stretches theirs.
 */
function calibrationPass(): number {
  const started = performance.now();
  const places = new Map<string, { x: number; y: number }>();
  for (let index = 0; index < 20_000; index++) places.set(`k${index}`, { x: index, y: index });
  let total = 0;
  for (const [key, place] of places) total += place.x + key.length;
  if (total < 0) {
    throw new ArgumentOutOfRangeError({ message: "the calibration total is negative" });
  }
  return performance.now() - started;
}

/**
 * The value in the middle of `values` once sorted (the mean of the two in the middle for an even
 * count), or 0 for none. One stalled run never moves it.
 */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle] ?? 0
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/**
 * The value `fraction` of the way up `values` once sorted (0.95 is the 95th percentile), or 0 for
 * none. A fraction outside 0 to 1 is held to it.
 */
export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((left, right) => left - right);
  const held = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 1));
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * held))] ?? 0;
}

/**
 * How many times slower than a quiet machine this process runs right now, never below 1: the
 * median of seven passes of a fixed calibration loop against what that loop takes quietly (#2986).
 * A unit test that guards "this stays cheap" multiplies its limit by it, so a loaded machine
 * scales the work and the limit together while a real slowdown of the code still fails. The hard
 * budgets stay in the benchmarks, where a solo reading counts (ADR-0336).
 */
export function loadScale(): number {
  calibrationPass();
  const passes = Array.from({ length: 7 }, calibrationPass);
  return Math.max(1, median(passes) / CALIBRATION_QUIET_MS);
}

/**
 * `limitMs` stretched by `loadScale`, for a timing test's absolute limit.
 */
export function scaledLimit(limitMs: number): number {
  return limitMs * loadScale();
}

/**
 * The words a timing line starts with when a hosted runner reports a reading instead of failing.
 */
export const HOSTED_TIMING_PREFIX = "timing reported on a hosted runner";

/**
 * Holds a measured time to its limit: `elapsedMs` must be under `limitMs`, as `assert(elapsed <
 * limit)` would. On a hosted runner (`NOTORIOUS_HOSTED_RUNNER=1`, ADR-0658) a reading over the
 * limit is printed as one line and the test goes on, since shared runners are slower than the
 * reference Windows machine that gates timing (ADR-0336); a reading that is not a finite number
 * fails everywhere, because nothing was measured. The limit is never changed.
 *
 * @param hosted Whether to report instead of fail; by default read from the environment.
 */
export function assertFasterThan(
  elapsedMs: number,
  limitMs: number,
  message: string,
  hosted: boolean = isHostedRunner(),
): void {
  // A reading that is not a finite number measured nothing, and is never "fast enough".
  assert(Number.isFinite(elapsedMs), `${message} (nothing was measured: ${elapsedMs})`);
  if (elapsedMs < limitMs) return;
  if (hosted) {
    printLine(`${HOSTED_TIMING_PREFIX}: ${message} (${elapsedMs} ms against ${limitMs} ms)`);
    return;
  }
  assert(false, `${message} (${elapsedMs} ms against ${limitMs} ms)`);
}

export { CALCULATION_NOTES, PROSE_LINES } from "./noteCorpus.ts";
/**
 * Removing and moving a folder something may still hold, tried again for a bounded time
 * (tools/folderRetry.ts).
 */
export { removeWithRetry, renameWithRetry } from "./folderRetry.ts";
