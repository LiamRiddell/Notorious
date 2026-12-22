/**
 * Paper picked up and put down (pickUps.ts, #1820): a block held rises over `duration-fast` and
 * settles over `duration-base`, each on its own curve; one picked up again mid settle rises from
 * where it is; reduced motion is at once and keeps the scale at 1; a drag past the most is at once;
 * a clock that is no number or steps back is read safely; a step lists every block to draw again.
 * Hostile: prototype words as ids, scales that are no numbers.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { MOST_RISING, type PickUpMotion, PickUps, pickUpScale } from "../src/pickUps.ts";

/**
 * A rise of 100 ms and a settle of 200 ms, both on straight curves.
 */
const MOTION: PickUpMotion = {
  reduced: false,
  riseMs: 100,
  settleMs: 200,
  rise: (progress) => progress,
  settle: (progress) => progress,
};

/**
 * The same with motion reduced: no time at all.
 */
const REDUCED: PickUpMotion = { ...MOTION, reduced: true, riseMs: 0, settleMs: 0 };

Deno.test("pick ups: a block nobody holds is at rest", () => {
  const pickUps = new PickUps();
  assertEquals(pickUps.shareOf("a", 0, MOTION), 0);
  assertEquals(pickUps.size, 0);
  assert(!pickUps.has("a"));
});

Deno.test("pick ups: a held block rises over the rise and stays up", () => {
  const pickUps = new PickUps();
  pickUps.hold(["a"], 1_000, MOTION);
  assertEquals(pickUps.shareOf("a", 1_000, MOTION), 0);
  assertAlmostEquals(pickUps.shareOf("a", 1_050, MOTION), 0.5);
  assertEquals(pickUps.shareOf("a", 1_100, MOTION), 1);
  assertEquals(pickUps.shareOf("a", 9_000, MOTION), 1);
  assert(pickUps.has("a"));
});

Deno.test("pick ups: a block let go settles over the longer settle, from where it is", () => {
  const pickUps = new PickUps();
  pickUps.hold(["a"], 0, MOTION);
  pickUps.hold(null, 1_000, MOTION);
  assertEquals(pickUps.shareOf("a", 1_000, MOTION), 1);
  assertAlmostEquals(pickUps.shareOf("a", 1_100, MOTION), 0.5);
  assertEquals(pickUps.shareOf("a", 1_200, MOTION), 0);
  // Let go half way up, it settles from half, over the whole settle.
  const half = new PickUps();
  half.hold(["a"], 0, MOTION);
  half.hold(null, 50, MOTION);
  assertAlmostEquals(half.shareOf("a", 50, MOTION), 0.5);
  assertAlmostEquals(half.shareOf("a", 150, MOTION), 0.25);
});

Deno.test("pick ups: a block picked up again while it settles rises from where it is", () => {
  const pickUps = new PickUps();
  pickUps.hold(["a"], 0, MOTION);
  pickUps.hold(null, 1_000, MOTION);
  pickUps.hold(["a"], 1_100, MOTION);
  assertAlmostEquals(pickUps.shareOf("a", 1_100, MOTION), 0.5);
  assertAlmostEquals(pickUps.shareOf("a", 1_150, MOTION), 0.75);
  assertEquals(pickUps.shareOf("a", 1_200, MOTION), 1);
});

Deno.test("pick ups: holding the same blocks again changes nothing", () => {
  const pickUps = new PickUps();
  pickUps.hold(["a", "b"], 0, MOTION);
  pickUps.hold(["a", "b"], 50, MOTION);
  assertAlmostEquals(pickUps.shareOf("a", 50, MOTION), 0.5);
  assertEquals(pickUps.size, 2);
});

Deno.test("pick ups: reduced motion is at once", () => {
  const pickUps = new PickUps();
  pickUps.hold(["a"], 0, REDUCED);
  assertEquals(pickUps.shareOf("a", 0, REDUCED), 1);
  assertEquals(pickUps.size, 0);
  pickUps.hold(null, 10, REDUCED);
  assertEquals(pickUps.shareOf("a", 10, REDUCED), 0);
});

Deno.test("pick ups: a block that changes at once is listed to be drawn again, once", () => {
  const pickUps = new PickUps();
  pickUps.hold(["a"], 0, REDUCED);
  pickUps.hold(null, 10, REDUCED);
  const touched: string[] = [];
  pickUps.step(20, REDUCED, (id) => touched.push(id));
  assertEquals(touched, ["a"]);
  pickUps.step(30, REDUCED, (id) => touched.push(id));
  assertEquals(touched, ["a"], "once, and not again");
});

Deno.test("pick ups: a drag past the most lifts the first and puts the rest up at once", () => {
  const pickUps = new PickUps();
  const ids = Array.from({ length: MOST_RISING + 50 }, (_, at) => `b${at}`);
  pickUps.hold(ids, 0, MOTION);
  assertEquals(pickUps.size, MOST_RISING);
  assertEquals(pickUps.shareOf(`b${MOST_RISING + 10}`, 0, MOTION), 1);
  assertEquals(pickUps.shareOf("b0", 0, MOTION), 0);
});

Deno.test("pick ups: a clock that is no number is at the end, and one that steps back at the start", () => {
  const pickUps = new PickUps();
  pickUps.hold(["a"], 1_000, MOTION);
  assertEquals(pickUps.shareOf("a", 500, MOTION), 0);
  assertEquals(pickUps.shareOf("a", Number.NaN, MOTION), 1);
  assertEquals(pickUps.shareOf("a", Number.POSITIVE_INFINITY, MOTION), 1);
  const never = new PickUps();
  never.hold(["a"], Number.NaN, MOTION);
  assertEquals(never.shareOf("a", 0, MOTION), 1);
  assertEquals(never.size, 0);
});

Deno.test("pick ups: a curve that answers no number is read as arrived", () => {
  const broken: PickUpMotion = { ...MOTION, rise: () => Number.NaN };
  const pickUps = new PickUps();
  pickUps.hold(["a"], 0, broken);
  assertEquals(pickUps.shareOf("a", 50, broken), 1);
});

Deno.test("pick ups: a step lists the blocks to draw again, and the settled ones end", () => {
  const pickUps = new PickUps();
  pickUps.hold(["a", "b"], 0, MOTION);
  let touched: string[] = [];
  pickUps.step(50, MOTION, (id) => touched.push(id));
  assertEquals(touched.toSorted(), ["a", "b"]);
  assertEquals(pickUps.size, 2);
  touched = [];
  pickUps.step(100, MOTION, (id) => touched.push(id));
  assertEquals(touched.toSorted(), ["a", "b"]);
  assertEquals(pickUps.size, 0);
  assert(pickUps.has("a"), "still held after the rise ends");
  touched = [];
  pickUps.step(200, MOTION, (id) => touched.push(id));
  assertEquals(touched, []);
});

Deno.test("pick ups: ids named like prototype words are plain ids", () => {
  const pickUps = new PickUps();
  pickUps.hold(PROTOTYPE_WORDS, 0, MOTION);
  for (const word of PROTOTYPE_WORDS) assert(pickUps.has(word));
  assertEquals(pickUps.shareOf("toString", 100, MOTION), 1);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
  pickUps.clear();
  assertEquals(pickUps.size, 0);
  assert(!pickUps.has("__proto__"));
});

Deno.test("pick up scale: from 1 at rest to the lifted scale held, 1 whatever the share when reduced", () => {
  assertEquals(pickUpScale(0, 1.02, false), 1);
  assertAlmostEquals(pickUpScale(0.5, 1.02, false), 1.01);
  assertAlmostEquals(pickUpScale(1, 1.02, false), 1.02);
  assertEquals(pickUpScale(1, 1.02, true), 1);
  // A share past either end is held to it.
  assertAlmostEquals(pickUpScale(7, 1.02, false), 1.02);
  assertEquals(pickUpScale(-3, 1.02, false), 1);
});

Deno.test("pick up scale: a share or a lifted scale that is no number, or no lift, is 1", () => {
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assertEquals(pickUpScale(edge, 1.02, false), 1);
    assertEquals(pickUpScale(1, edge, false), 1);
  }
  assertEquals(pickUpScale(1, 0.5, false), 1);
  assertEquals(pickUpScale(1, 1, false), 1);
});
