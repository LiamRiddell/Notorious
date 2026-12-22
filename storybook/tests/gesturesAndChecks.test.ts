/// <reference lib="dom" />
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import {
  describeValue,
  expectDefined,
  expectNear,
  expectRectInside,
  expectSameList,
  expectTrue,
  StoryCheckError,
} from "../harness/assertions.ts";
import {
  buttonsFor,
  clickOnCanvas,
  dragOnCanvas,
  MAX_DRAG_STEPS,
  MAX_PACE_MS,
  MAX_STEADY_WAIT_MS,
  MAX_WHEEL_REPEAT,
  pathBetween,
  pauseAfterMove,
  steadyOptions,
  steadyWaitStep,
  wheelOnCanvas,
  wheelRepeat,
} from "../harness/gestures.ts";
import { inTextBand, zoomedAboutMiddle } from "../harness/largeKindPlays.ts";
import { clearOfTheEdge } from "../harness/handleOnScreen.ts";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";

Deno.test("gestures: each button holds its own bit, anything else holds none", () => {
  assertEquals(buttonsFor(0), 1);
  assertEquals(buttonsFor(1), 4);
  assertEquals(buttonsFor(2), 2);
  for (const value of [...NUMERIC_EDGES, 3, 4, -1]) {
    if (value === 0 || Object.is(value, -0)) continue;
    assertEquals(buttonsFor(value), 0, String(value));
  }
});

Deno.test("gestures: a drag's path is evenly spaced and ends where it is aimed", () => {
  const path = pathBetween({ x: 0, y: 0 }, { x: 100, y: -40 }, 4);
  assertEquals(path, [
    { x: 25, y: -10 },
    { x: 50, y: -20 },
    { x: 75, y: -30 },
    { x: 100, y: -40 },
  ]);
  assertEquals(pathBetween({ x: 1, y: 1 }, { x: 1, y: 1 }, 1), [{
    x: 1,
    y: 1,
  }]);
});

Deno.test("gestures: a hostile step count or point never floods the page", () => {
  const from = { x: 0, y: 0 };
  const to = { x: 10, y: 10 };
  assertEquals(pathBetween(from, to, 1e9).length, MAX_DRAG_STEPS);
  for (const steps of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(pathBetween(from, to, steps).length, 1, String(steps));
  }
  assertEquals(pathBetween({ x: Number.NaN, y: 0 }, to, 4), []);
  assertEquals(pathBetween(from, { x: 0, y: Number.POSITIVE_INFINITY }, 4), []);
});

Deno.test("checks: near numbers pass and far or broken ones fail with what happened", () => {
  expectNear(10.4, 10, 0.5, "x");
  expectNear(-3, -3, 0, "y");
  const error = assertThrows(
    () => expectNear(12, 10, 1, "the card's x"),
    StoryCheckError,
  );
  assert(
    error.message.includes("the card's x") && error.message.includes("12"),
  );
  for (
    const value of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]
  ) {
    assertThrows(
      () => expectNear(value, value, 1e9, "broken"),
      StoryCheckError,
    );
  }
  expectNear(1, 2, -1, "a negative tolerance counts as its size");
});

Deno.test("checks: lists, conditions and missing values", () => {
  expectSameList(["a", "b"], ["a", "b"], "list");
  expectSameList([], [], "empty");
  // A list that differs in length or in a NaN is refused, and NaN equals NaN.
  assertThrows(
    () => expectSameList(["a"], ["a", "b"], "list"),
    StoryCheckError,
    "list",
  );
  // The first difference is named apart from the two lists, which the message cuts short.
  assertThrows(
    () => expectSameList(["a", "x", "c"], ["a", "b", "c"], "list"),
    StoryCheckError,
    '(first difference at 1: "b" expected, "x" found)',
  );
  assertThrows(
    () => expectSameList(["a"], ["a", "b"], "list"),
    StoryCheckError,
    '(first difference at 1: "b" expected, undefined found)',
  );
  assertThrows(
    () => expectSameList([Number.NaN], [0], "list"),
    StoryCheckError,
  );
  expectSameList([Number.NaN], [Number.NaN], "NaN is NaN");
  // A false condition and a missing value are refused naming the thing expected.
  expectTrue(true, "true");
  assertThrows(
    () => expectTrue(false, "a thing"),
    StoryCheckError,
    "expected a thing",
  );
  assertEquals(expectDefined(0, "zero"), 0);
  assertThrows(
    () => expectDefined(undefined, "a card"),
    StoryCheckError,
    "a card",
  );
});

Deno.test("checks: any value can be described, even ones that cannot become JSON", () => {
  const cyclic: Record<string, unknown> = {};
  cyclic["self"] = cyclic;
  for (
    const value of [...VALUE_EDGES, cyclic, Number.NaN, "x".repeat(10_000)]
  ) {
    const text = describeValue(value);
    assert(typeof text === "string" && text.length <= 202);
  }
  assertEquals(describeValue(Number.NaN), "NaN");
  assertEquals(describeValue(10n), "a bigint");
  assertEquals(describeValue(undefined), "undefined");
});

Deno.test("gestures: a wait for a steady camera always ends", () => {
  assertEquals(steadyOptions({}), { frames: 6, timeoutMs: 3_000 });
  assertEquals(steadyOptions({ frames: 2.6, timeoutMs: 50 }), {
    frames: 3,
    timeoutMs: 50,
  });
  // Not finite, negative or huge: the defaults or the limits, never a wait without end.
  for (const number of NUMERIC_EDGES) {
    const options = steadyOptions({ frames: number, timeoutMs: number });
    assert(options.frames >= 1 && options.frames <= 600, String(number));
    assert(
      options.timeoutMs >= 0 && options.timeoutMs <= MAX_STEADY_WAIT_MS,
      String(number),
    );
  }
  assertEquals(steadyOptions({ timeoutMs: Number.NaN }).timeoutMs, 3_000);
  assertEquals(
    steadyOptions({ timeoutMs: Number.POSITIVE_INFINITY }).timeoutMs,
    3_000,
  );
  assertEquals(steadyOptions({ frames: -5 }).frames, 1);
});

Deno.test("gestures: a camera still moving at the limit is refused, a stopped one gets its frames (#1403)", () => {
  // Ordinary: done once still for the frames asked, waiting before the limit either way.
  assertEquals(steadyWaitStep(100, 6, 6, 3_000), "done");
  assertEquals(steadyWaitStep(100, 0, 6, 3_000), "wait");
  assertEquals(steadyWaitStep(100, 3, 6, 3_000), "wait");
  // At the limit: a camera that moved on the last frame is refused; one that has stopped, on a
  // machine too loaded to draw six frames in three seconds, is given the rest of them.
  assertEquals(steadyWaitStep(3_001, 0, 6, 3_000), "moving");
  assertEquals(steadyWaitStep(3_001, 2, 6, 3_000), "wait");
  assertEquals(steadyWaitStep(3_001, 6, 6, 3_000), "done");
  // Never without end: past MAX_STEADY_WAIT_MS even a stopped camera is refused.
  assertEquals(steadyWaitStep(MAX_STEADY_WAIT_MS + 1, 5, 6, 3_000), "moving");
  // A limit of 0 refuses a moving camera at once and still waits for a stopped one.
  assertEquals(steadyWaitStep(1, 0, 6, 0), "moving");
  assertEquals(steadyWaitStep(1, 1, 6, 0), "wait");
});

Deno.test("gestures: hostile: a count or a clock that is not a number never passes as steady", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert(steadyWaitStep(100, value, 6, 3_000) !== "done", String(value));
    assertEquals(steadyWaitStep(value, 6, 6, 3_000), "done");
    assertEquals(steadyWaitStep(value, 0, 6, 3_000), "moving");
  }
  // Negative still frames are no still frames.
  assertEquals(steadyWaitStep(3_001, -1, 6, 3_000), "moving");
});

Deno.test("gestures: a wheel turn sends a whole number of events within the limit", () => {
  assertEquals(wheelRepeat(undefined), 1);
  assertEquals(wheelRepeat(2.7), 3);
  assertEquals(wheelRepeat(0), 1);
  assertEquals(wheelRepeat(1e9), MAX_WHEEL_REPEAT);
  for (const number of NUMERIC_EDGES) {
    const repeat = wheelRepeat(number);
    assert(
      Number.isInteger(repeat) && repeat >= 1 && repeat <= MAX_WHEEL_REPEAT,
      String(number),
    );
  }
});

Deno.test("gestures: points that are not finite are refused before anything is pressed", async () => {
  // A canvas that fails the test if any event reaches it.
  const canvas = {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    dispatchEvent: () => {
      throw new Error("an event was dispatched");
    },
  };
  // The gestures are typed for a real element; the fake goes in as a hostile caller's would.
  const on = (
    gesture: (...values: never[]) => Promise<void>,
    ...values: unknown[]
  ) => {
    const pending: Promise<unknown> = Reflect.apply(gesture, undefined, [
      canvas,
      ...values,
    ]);
    return pending;
  };
  const good = { x: 10, y: 10 };
  for (
    const number of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]
  ) {
    const bad = { x: number, y: 10 };
    await assertRejects(() => on(dragOnCanvas, bad, good), ArgumentOutOfRangeError);
    await assertRejects(() => on(dragOnCanvas, good, bad), ArgumentOutOfRangeError);
    await assertRejects(() => on(clickOnCanvas, bad), ArgumentOutOfRangeError);
    await assertRejects(() => on(wheelOnCanvas, bad, 120), ArgumentOutOfRangeError);
    await assertRejects(() => on(wheelOnCanvas, good, number), ArgumentOutOfRangeError);
    await assertRejects(
      () => on(wheelOnCanvas, good, 1, { deltaX: number }),
      ArgumentOutOfRangeError,
    );
  }
  await assertRejects(() => on(clickOnCanvas, undefined), ArgumentOutOfRangeError);
});

Deno.test("expectRectInside: a rectangle whole inside passes, one cut by an edge or empty fails", () => {
  const size = { width: 1264, height: 784 };
  expectRectInside({ x: 0, y: 10, w: 100, h: 50 }, size, "the card");
  expectRectInside({ x: 1164, y: 734, w: 100, h: 50 }, size, "the card at the corner");
  for (
    const rect of [
      { x: -1, y: 10, w: 100, h: 50 },
      { x: 1165, y: 10, w: 100, h: 50 },
      { x: 10, y: 735, w: 100, h: 50 },
      { x: Number.NaN, y: 0, w: 1, h: 1 },
      { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 1 },
    ]
  ) {
    assertThrows(() => expectRectInside(rect, size, "the card"), StoryCheckError, "the card");
  }
});

Deno.test("gestures: a drag moves a frame at a time unless it is paced by the clock (#3702)", () => {
  assertEquals(pauseAfterMove(undefined, false), null);
  assertEquals(pauseAfterMove(undefined, true), null);
  // Paced, each move but the last waits the pace, and the last releases in its own task.
  assertEquals(pauseAfterMove(8, false), 8);
  assertEquals(pauseAfterMove(8, true), 0);
});

Deno.test("gestures: a pace is kept between 1 ms and under the hold that loses a throw, and a hostile one is a frame", () => {
  assertEquals(pauseAfterMove(0, false), 1);
  assertEquals(pauseAfterMove(-5, false), 1);
  assertEquals(pauseAfterMove(0.4, false), 1);
  assertEquals(pauseAfterMove(10_000, false), MAX_PACE_MS);
  assertEquals(pauseAfterMove(Number.POSITIVE_INFINITY, false), null);
  assertEquals(pauseAfterMove(Number.NaN, false), null);
  assert(MAX_PACE_MS < 50, "a paced move never reads as a pointer held still");
});

Deno.test("clearOfTheEdge: a point is clear only inside the canvas and 32 pixels from every side", () => {
  const clear = (x: number, y: number) => clearOfTheEdge({ x, y }, 1280, 784);
  assertEquals(clear(640, 392), true);
  // The zone's own line is clear, one pixel into it is not, on each side.
  assertEquals(clear(32, 392), true);
  assertEquals(clear(31, 392), false);
  assertEquals(clear(1248, 392), true);
  assertEquals(clear(1249, 392), false);
  assertEquals(clear(640, 32), true);
  assertEquals(clear(640, 31), false);
  assertEquals(clear(640, 752), true);
  assertEquals(clear(640, 753), false);
  // Past the canvas, which a pointer can be (the edge scroll runs at full speed there), and hostile numbers.
  assertEquals(clear(640, 895), false);
  assertEquals(clear(-5, 392), false);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(clear(value, 392), false);
    assertEquals(clear(640, value), false);
  }
});

Deno.test("zoomedAboutMiddle: the board point under the middle stays there, whatever the factor", () => {
  const camera = { x: -899.29, y: -271.06, zoom: 0.265625 };
  for (const factor of [0.9, 1, 2, 0.01]) {
    const zoomed = zoomedAboutMiddle(camera, 1280, 784, factor);
    assertEquals(zoomed.zoom, camera.zoom * factor);
    // The board point at screen (640, 392) before and after.
    assert(Math.abs(camera.x + 640 / camera.zoom - (zoomed.x + 640 / zoomed.zoom)) < 1e-9);
    assert(Math.abs(camera.y + 392 / camera.zoom - (zoomed.y + 392 / zoomed.zoom)) < 1e-9);
  }
  // A factor that is no number gives a camera that is no number, for the caller to refuse.
  assert(Number.isNaN(zoomedAboutMiddle(camera, 1280, 784, Number.NaN).zoom));
});

Deno.test("inTextBand: from 3.6 pixels up to 4 is the band, and nothing that is no number is in it", () => {
  assertEquals(inTextBand(3.59), false);
  assertEquals(inTextBand(3.6000000000000005), true);
  assertEquals(inTextBand(3.99), true);
  assertEquals(inTextBand(4), false);
  assertEquals(inTextBand(9.8), false);
  assertEquals(inTextBand(0), false);
  assertEquals(inTextBand(-1), false);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(inTextBand(value), false);
  }
});
