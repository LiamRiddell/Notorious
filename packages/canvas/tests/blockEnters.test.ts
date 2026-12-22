/**
 * @module
 * Tests for the enter of a new block (../src/blockEnters.ts, rule P4 of ADR-0417): a fade and a
 * scale from 0.96 over `duration-base` on `ease-out-strong`, a fade alone over `duration-fast`
 * when motion is reduced, capped at MOST_ENTERING blocks a change, with a clock that steps back
 * or is not a number held to its ends, and hostile ids as plain names.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { DURATION, MotionPolicy } from "@notorious/ui/motion";
import { sceneMotion } from "../src/canvasMotion.ts";
import { BlockEnters, ENTER_FROM, enterLook, MOST_ENTERING } from "../src/blockEnters.ts";

/**
 * A scene motion over a system that asks for reduced motion or not.
 */
function motionOf(reduced: boolean) {
  const query = { matches: reduced, addEventListener: () => {}, removeEventListener: () => {} };
  return sceneMotion(new MotionPolicy({ query, root: null })).enter;
}

Deno.test("block enters: a fade and a scale from 0.96 over duration-base on ease-out-strong", () => {
  const motion = motionOf(false);
  assertEquals(motion.enterMs, DURATION["duration-base"]);
  assertEquals(enterLook(0, motion), { alpha: 0, scale: ENTER_FROM });
  const half = enterLook(motion.enterMs / 2, motion);
  assert(half !== undefined);
  // ease-out-strong is most of the way at half the time, and the scale goes with it.
  assert(half.alpha > 0.5 && half.alpha < 1, `alpha ${half.alpha}`);
  assert(half.scale > ENTER_FROM && half.scale < 1, `scale ${half.scale}`);
  assertEquals(half.scale, ENTER_FROM + (1 - ENTER_FROM) * half.alpha);
  assertEquals(enterLook(motion.enterMs, motion), undefined, "whole once the time is up");
  assertEquals(enterLook(motion.enterMs * 10, motion), undefined);
});

Deno.test("block enters: reduced motion fades over duration-fast and never scales", () => {
  const motion = motionOf(true);
  assertEquals([motion.reduced, motion.enterMs], [true, DURATION["duration-fast"]]);
  const mid = enterLook(motion.enterMs / 2, motion);
  assert(mid !== undefined && mid.alpha > 0 && mid.alpha < 1);
  assertEquals(mid.scale, 1);
  assertEquals(enterLook(motion.enterMs, motion), undefined);
});

Deno.test("block enters: a clock that steps back draws the start, and one that is no number draws it whole", () => {
  const motion = motionOf(false);
  assertEquals(enterLook(-500, motion), { alpha: 0, scale: ENTER_FROM });
  for (const edge of NUMERIC_EDGES) {
    const look = enterLook(edge, motion);
    // Never a value outside the two ends, whatever the clock says.
    if (look !== undefined) {
      assert(look.alpha >= 0 && look.alpha <= 1 && look.scale >= ENTER_FROM && look.scale <= 1);
    }
  }
  assertEquals(enterLook(Number.NaN, motion), undefined);
  // A duration of 0 enters nothing.
  assertEquals(enterLook(0, { ...motion, enterMs: 0 }), undefined);
});

Deno.test("block enters: a change brings at most MOST_ENTERING blocks, and a count past it none", () => {
  const motion = motionOf(false);
  const enters = new BlockEnters();
  const ids = (count: number) => Array.from({ length: count }, (_, at) => `b${at}`);
  enters.arrive(ids(MOST_ENTERING), 0);
  assertEquals(enters.size, MOST_ENTERING);
  assert(enters.lookOf("b0", 0, motion) !== undefined);
  enters.clear();
  enters.arrive(ids(MOST_ENTERING + 1), 0);
  assertEquals(enters.size, 0, "a paste of thousands is drawn whole");
  enters.arrive([], 0);
  assertEquals(enters.size, 0);
  // A start past the cap while full is refused, an id already entering restarts.
  enters.arrive(ids(MOST_ENTERING), 0);
  assertEquals(enters.start("extra", 0), false);
  assertEquals(enters.start("b3", 5), true);
});

Deno.test("block enters: a step lists who is still entering and who landed, which then end", () => {
  const motion = motionOf(false);
  const enters = new BlockEnters();
  enters.start("early", 0);
  enters.start("late", 100);
  const first = enters.step(motion.enterMs, motion);
  assertEquals([[...first.entering], [...first.landed]], [["late"], ["early"]]);
  assertEquals(enters.has("early"), false);
  assertEquals(enters.has("late"), true);
  assertEquals(enters.lookOf("early", motion.enterMs, motion), undefined);
  // The next step reuses the lists: a caller reads them at once.
  const second = enters.step(100 + motion.enterMs, motion);
  assertEquals([[...second.entering], [...second.landed]], [[], ["late"]]);
  assertEquals(enters.size, 0);
});

Deno.test("block enters: a start with a time that is no number is refused", () => {
  const enters = new BlockEnters();
  for (const edge of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))) {
    assertEquals(enters.start("a", edge), false);
  }
  assertEquals(enters.size, 0);
  assertEquals(enters.drop("a"), false);
});

Deno.test("block enters: prototype words as ids are plain names", async () => {
  const motion = motionOf(false);
  await expectPrototypeUntouched(() => {
    const enters = new BlockEnters();
    for (const word of PROTOTYPE_WORDS) enters.start(word, 0);
    assertEquals(enters.size, PROTOTYPE_WORDS.length);
    for (const word of PROTOTYPE_WORDS) assert(enters.lookOf(word, 0, motion) !== undefined, word);
    assertEquals(enters.lookOf("never", 0, motion), undefined);
    for (const word of PROTOTYPE_WORDS) enters.drop(word);
    assertEquals(enters.size, 0);
  });
});
