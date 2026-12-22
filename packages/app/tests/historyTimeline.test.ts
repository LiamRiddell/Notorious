/**
 * The window of a board's timeline the page reads (../src/historyTimeline.ts, #453): the newest
 * changes of a long history, and never a start outside it for any count.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { TIMELINE_WINDOW, windowStart } from "../src/historyTimeline.ts";

Deno.test("history timeline: the window starts at the newest changes of a long history", () => {
  assertEquals(windowStart(0), 0);
  assertEquals(windowStart(TIMELINE_WINDOW), 0);
  assertEquals(windowStart(TIMELINE_WINDOW + 1), 1);
  assertEquals(windowStart(10_000), 10_000 - TIMELINE_WINDOW);
  for (const edge of NUMERIC_EDGES) {
    const start = windowStart(edge);
    assert(Number.isSafeInteger(start) && start >= 0, `window for ${edge}`);
  }
});

Deno.test("history timeline: a count that is no whole number reads from the first change", () => {
  for (
    const count of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, Number.MAX_SAFE_INTEGER + 2]
  ) {
    assertEquals(windowStart(count), 0, String(count));
  }
});
