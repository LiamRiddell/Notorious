import { assert, assertEquals, assertThrows } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
import {
  type DateHolder,
  SCREENSHOT_LOCALE,
  SCREENSHOT_TIME,
  SCREENSHOT_TIME_ZONE,
  shiftClock,
  shiftedClockScript,
} from "../scripts/screenshotClock.ts";

/**
 * A stand-in for a page's global object, with the real `Date`.
 */
function holder(): DateHolder {
  return { Date };
}

/**
 * How far a moved clock may read from the time it was moved to, after a test's few steps.
 */
const SLACK_MS = 5_000;

Deno.test("screenshot clock: the pictures are taken at 09:00 UTC on 2 November 2026, in American English", () => {
  assertEquals(new Date(SCREENSHOT_TIME).toISOString(), "2026-11-02T09:00:00.000Z");
  assertEquals(SCREENSHOT_TIME_ZONE, "UTC");
  assertEquals(SCREENSHOT_LOCALE, "en-US");
});

Deno.test("screenshot clock: now, a new Date and Date() read the moved time and run on", () => {
  const page = holder();
  shiftClock(page, SCREENSHOT_TIME);
  const now = page.Date.now();
  assert(now >= SCREENSHOT_TIME && now - SCREENSHOT_TIME < SLACK_MS, `now read ${now}`);
  const made = new page.Date().getTime();
  assert(made >= now && made - SCREENSHOT_TIME < SLACK_MS, `a new Date read ${made}`);
  // Called as a function, Date answers the moved time as text, as the real one answers now.
  assert(page.Date().includes("2026"), page.Date());
});

Deno.test("screenshot clock: a given moment, Date.UTC, Date.parse and instanceof are as before", () => {
  const page = holder();
  shiftClock(page, SCREENSHOT_TIME);
  assertEquals(new page.Date(0).getTime(), 0);
  assertEquals(new page.Date("2020-01-01T00:00:00Z").getTime(), Date.UTC(2020, 0, 1));
  assertEquals(new page.Date(2020, 0, 1).getFullYear(), 2020);
  assertEquals(page.Date.UTC(2020, 0, 1), Date.UTC(2020, 0, 1));
  assertEquals(page.Date.parse("2020-01-01T00:00:00Z"), Date.UTC(2020, 0, 1));
  assert(new page.Date() instanceof Date);
  assert(new page.Date() instanceof page.Date);
});

Deno.test("screenshot clock: moving twice moves from the moved clock, never the real one", () => {
  const page = holder();
  shiftClock(page, SCREENSHOT_TIME);
  shiftClock(page, 0);
  assert(Math.abs(page.Date.now()) < SLACK_MS, `now read ${page.Date.now()}`);
  // The global Date this test runs by is never touched.
  assert(Date.now() > SCREENSHOT_TIME - 365 * 24 * 3_600_000);
});

Deno.test("screenshot clock: the script carries the function and the time, and nothing else", () => {
  const script = shiftedClockScript(SCREENSHOT_TIME);
  assert(script.startsWith("("), script);
  assert(script.endsWith(`)(globalThis, ${SCREENSHOT_TIME});`), script);
  assert(script.includes("Proxy"), script);
  assert(!script.includes("import"), "the script uses nothing from outside");
});

Deno.test("screenshot clock: the script runs on its own, as a page runs it, and moves only that page's clock", () => {
  const page = holder();
  // The page runs the text with nothing of this module in reach: `globalThis` is its own.
  const run = new Function("globalThis", shiftedClockScript(SCREENSHOT_TIME));
  run(page);
  const now = page.Date.now();
  assert(now >= SCREENSHOT_TIME && now - SCREENSHOT_TIME < SLACK_MS, `now read ${now}`);
  assertEquals(new page.Date(0).getTime(), 0);
  assert(Date.now() > SCREENSHOT_TIME - 365 * 24 * 3_600_000, "this test's own clock moved");
});

Deno.test("screenshot clock: a time no Date holds is refused", () => {
  for (const time of [Number.NaN, Infinity, -Infinity, 8.64e15 + 1, -8.64e15 - 1]) {
    assertThrows(() => shiftedClockScript(time), ArgumentOutOfRangeError);
  }
  for (const time of NUMERIC_EDGES) {
    if (Number.isFinite(time) && Math.abs(time) <= 8.64e15) {
      assert(shiftedClockScript(time).includes(String(time)));
    } else assertThrows(() => shiftedClockScript(time), ArgumentOutOfRangeError);
  }
  assert(shiftedClockScript(8.64e15).includes("8640000000000000"));
});
