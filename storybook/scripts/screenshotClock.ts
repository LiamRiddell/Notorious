/**
 * @module
 * The clock every screenshot is taken by (#1413). A screen that shows when something happened
 * ("When: Nov 2, 2026, 9:00 AM" on the crash screen) or how long ago ("opened 4 weeks ago" beside
 * a vault) would draw a different picture each hour or day, and its baseline would fail the
 * next morning with nothing changed. Each story's page starts its `Date` at SCREENSHOT_TIME
 * instead, in the UTC time zone and American English, from which it runs at the real pace, so a
 * play that waits for time to pass still sees it pass. Only `Date` is moved: the timers,
 * animation frames and `performance.now()` the board draws by are the browser's own.
 */
import { ArgumentOutOfRangeError } from "../../packages/validation/errors.ts";

/**
 * The moment every story's page starts at: 2 November 2026, 09:00 UTC.
 */
export const SCREENSHOT_TIME = Date.UTC(2026, 10, 2, 9, 0, 0);

/**
 * The time zone the pictures are taken in, the same on every machine.
 */
export const SCREENSHOT_TIME_ZONE = "UTC";

/**
 * The language the browser reports to the pictures' pages, the same on every machine.
 */
export const SCREENSHOT_LOCALE = "en-US";

/**
 * What the clock is moved on: a page's global object, or a stand-in for one in a test.
 */
export interface DateHolder {
  Date: DateConstructor;
}

/**
 * Moves `holder`'s `Date` so that now reads `time` and runs on from there at the real pace: a
 * `Date` made with no arguments, `Date.now()` and `Date()` called as a function read the moved
 * time; a `Date` of a given moment, `Date.UTC`, `Date.parse` and `instanceof Date` are as before.
 * It runs inside the page as written (shiftedClockScript), so it uses nothing from outside.
 */
export function shiftClock(holder: DateHolder, time: number): void {
  const realDate = holder.Date;
  const offset = time - realDate.now();
  const now = () => realDate.now() + offset;
  holder.Date = new Proxy(realDate, {
    construct: (original, args, newTarget) =>
      Reflect.construct(original, args.length === 0 ? [now()] : args, newTarget),
    apply: () => new realDate(now()).toString(),
    get: (original, key, receiver) => key === "now" ? now : Reflect.get(original, key, receiver),
  });
}

/**
 * The script a page runs before its own, which moves its clock to `time` (shiftClock). A time
 * that is not a finite number of milliseconds a `Date` can hold is refused.
 */
export function shiftedClockScript(time: number): string {
  if (!Number.isFinite(time) || Math.abs(time) > 8.64e15) {
    throw new ArgumentOutOfRangeError({ message: `no Date holds the time ${time}` });
  }
  return `(${shiftClock.toString()})(globalThis, ${time});`;
}
