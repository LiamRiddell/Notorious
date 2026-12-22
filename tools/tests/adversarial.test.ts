/**
 * @module
 *
 * Tests of the test kit's own helpers.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import {
  eventually,
  loadScale,
  median,
  percentile,
  present,
  PROTOTYPE_WORDS,
  scaledLimit,
} from "../adversarial.ts";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";

Deno.test("present: answers a value that is there, and names one that is missing", () => {
  assertEquals(present("id"), "id");
  // Falsy values are values: only null and undefined are missing.
  assertEquals(present(0), 0);
  assertEquals(present(""), "");
  assertEquals(present(false), false);
  assertEquals(present(Number.NaN), Number.NaN);
  assertEquals(present([1, 2][1]), 2);
  assertThrows(() => present(null), Error, "value is missing");
  assertThrows(() => present([1][3], "the fourth item"), Error, "the fourth item is missing");
  assertThrows(() => present(new Map<string, string>().get("constructor"), "constructor"));
});

Deno.test("eventually: answers the first answer that is there, waiting through the ones that are not", async () => {
  let asked = 0;
  const answers = [null, undefined, false, "ready"];
  assertEquals(await eventually(() => answers[asked++] ?? null, "the answer"), "ready");
  assertEquals(asked, 4);
  // An asynchronous check is awaited, and true is an answer.
  assertEquals(await eventually(() => Promise.resolve(true), "a promise"), true);
});

Deno.test("eventually: boundary: zero and empty text are answers, not a reason to wait", async () => {
  assertEquals(await eventually(() => 0, "zero", 50), 0);
  assertEquals(await eventually(() => "", "empty text", 50), "");
});

Deno.test("eventually: a wait that never ends fails by name once its limit passes", async () => {
  const started = performance.now();
  await assertRejects(
    () => eventually(() => null, "the vault saving", 30, 5),
    Error,
    "the vault saving did not happen within 30 ms",
  );
  assertEquals(performance.now() - started >= 30, true);
});

Deno.test("eventually: a check that throws fails the wait at once", async () => {
  let asked = 0;
  await assertRejects(
    () =>
      eventually(() => {
        asked++;
        throw new Error("the disk is full");
      }, "a save"),
    Error,
    "the disk is full",
  );
  assertEquals(asked, 1);
});

Deno.test("eventually: hostile limits are refused before anything is asked", async () => {
  for (const limit of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    let asked = false;
    const check = () => {
      asked = true;
      return "x";
    };
    await assertRejects(
      () => eventually(check, "x", limit),
      ArgumentOutOfRangeError,
      "limitMs",
      String(limit),
    );
    await assertRejects(
      () => eventually(check, "x", 50, limit),
      ArgumentOutOfRangeError,
      "pauseMs",
    );
    assertEquals(asked, false);
  }
  // A prototype word as the name is only words in the message.
  for (const word of PROTOTYPE_WORDS) {
    await assertRejects(() => eventually(() => null, word, 1, 1), Error, word);
  }
});

Deno.test("median: the middle value, so one stalled run never moves it", () => {
  assertEquals(median([]), 0);
  assertEquals(median([7]), 7);
  assertEquals(median([5, 1, 3]), 3);
  assertEquals(median([4, 1, 3, 2]), 2.5);
  assertEquals(median([1, 1, 1, 1, 900]), 1);
});

Deno.test("percentile: reads the sorted values, holds a fraction to 0 to 1 and never throws", () => {
  const values = Array.from({ length: 100 }, (_, index) => 100 - index);
  assertEquals(percentile(values, 0.95), 96);
  assertEquals(percentile(values, 0), 1);
  assertEquals(percentile(values, 1), 100);
  assertEquals(percentile(values, 5), 100);
  assertEquals(percentile(values, -1), 1);
  assertEquals(percentile(values, Number.NaN), 100);
  assertEquals(percentile([], 0.5), 0);
});

Deno.test("load scale: never below 1, finite, and a limit grows with it and never shrinks", () => {
  const scale = loadScale();
  assertEquals(Number.isFinite(scale) && scale >= 1, true);
  assertEquals(scaledLimit(16) >= 16, true);
  assertEquals(scaledLimit(0), 0);
});
