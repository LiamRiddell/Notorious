/**
 * @module
 * The reading of the load of 10,000 comments (#2983): the page's answer is read as a watch only when
 * it is one, and the longest task is the longest that ends at or after the first pin. Hostile: an
 * answer that is not an object, tasks that are not numbers, prototype words, and times that are not
 * finite or run backwards.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { loadWatch, longestPinTask, pinTasks, WATCH_LOAD } from "../scripts/commentLoadRun.ts";

Deno.test("comment load: the longest task is the longest that ends at or after the first pin", () => {
  const watch = {
    firstPin: 1_000,
    lastPin: 1_500,
    tasks: [
      { start: 100, end: 900 },
      { start: 900, end: 1_000 },
      { start: 1_100, end: 1_130.04 },
      { start: 1_200, end: 1_220 },
    ],
  };
  assertEquals(longestPinTask(watch), 100);
  assertEquals(longestPinTask({ ...watch, firstPin: 1_001 }), 30);
  assertEquals(longestPinTask({ firstPin: 5_000, lastPin: 5_001, tasks: watch.tasks }), 0);
  assertEquals(longestPinTask({ firstPin: 0, lastPin: 0, tasks: [] }), 0);
});

Deno.test("comment load: an answer that is not a watch is none", () => {
  assertEquals(loadWatch(null), null);
  assertEquals(loadWatch(undefined), null);
  assertEquals(loadWatch("watch"), null);
  assertEquals(loadWatch({ firstPin: null, lastPin: null, tasks: [] }), null);
  assertEquals(loadWatch({ firstPin: 10 }), null);
  assertEquals(
    loadWatch({ firstPin: 10, lastPin: 5, tasks: [] }),
    null,
    "the last pin before the first",
  );
  for (const edge of NUMERIC_EDGES) {
    if (typeof edge === "number" && Number.isFinite(edge)) continue;
    assertEquals(loadWatch({ firstPin: edge, lastPin: edge, tasks: [] }), null);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(loadWatch({ [word]: 1 }), null);
  }
});

Deno.test("comment load: tasks that are not numbers, not finite or run backwards are left out", () => {
  const watch = loadWatch({
    firstPin: 0,
    lastPin: 100,
    tasks: [
      null,
      "task",
      { start: "1", end: 2 },
      { start: Number.NaN, end: 2 },
      { start: 5, end: 1 },
      { start: 1, end: Number.POSITIVE_INFINITY },
      { start: 10, end: 70 },
    ],
  });
  assertEquals(watch?.tasks, [{ start: 10, end: 70 }]);
  assertEquals(longestPinTask(watch ?? { firstPin: 0, lastPin: 0, tasks: [] }), 60);
});

Deno.test("comment load: the watching script is on the page before the story and watches both things", () => {
  assert(WATCH_LOAD.includes("longtask"));
  assert(WATCH_LOAD.includes("[data-comment-pin]"));
  assert(WATCH_LOAD.includes("notoriousProbeLoad"));
});

Deno.test("comment load: the tasks after the first pin are listed longest first with where they began", () => {
  const watch = {
    firstPin: 1_000,
    lastPin: 1_500,
    tasks: [
      { start: 100, end: 900 },
      { start: 950, end: 1_060 },
      { start: 1_100, end: 1_130 },
      { start: 1_400, end: 1_751 },
    ],
  };
  assertEquals(pinTasks(watch), [
    { startMs: 400, durationMs: 351 },
    { startMs: -50, durationMs: 110 },
    { startMs: 100, durationMs: 30 },
  ]);
  assertEquals(pinTasks({ firstPin: 9_999, lastPin: 10_000, tasks: watch.tasks }), []);
});

Deno.test("comment load: a task that began after the last pin was added is not the pins' own", () => {
  const watch = {
    firstPin: 1_000,
    lastPin: 1_200,
    tasks: [{ start: 1_300, end: 1_900 }, { start: 1_100, end: 1_160 }],
  };
  assertEquals(longestPinTask(watch), 60);
  assertEquals(pinTasks(watch), [{ startMs: 100, durationMs: 60 }]);
});

Deno.test("comment load: the longest task of a load with no task over 50 ms is 0", () => {
  assertEquals(longestPinTask({ firstPin: 5, lastPin: 9, tasks: [] }), 0);
});
