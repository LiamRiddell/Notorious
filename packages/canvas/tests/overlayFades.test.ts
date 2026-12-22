/**
 * @module
 * Tests for the overlay's fades (#1724, design specification 4.13, 4.15 and 4.17): the hover line
 * fading in and out on `duration-fast`, the selection fading in only when it is new, the handle
 * under the pointer growing (and only changing color under reduced motion), and the guides fading
 * in and pulsing once on a snap. Interrupting a fade starts from where it is.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { MotionPolicy } from "@notorious/ui/motion";
import { sceneMotion } from "../src/canvasMotion.ts";
import {
  Fade,
  type FadeInput,
  GUIDE_PULSE_LOW,
  guideKey,
  OverlayFades,
} from "../src/overlayFades.ts";

/**
 * The scene's motion over a system that asks for reduced motion or not.
 */
function motionFor(reduced: boolean) {
  const query = { matches: reduced, addEventListener: () => {}, removeEventListener: () => {} };
  return sceneMotion(new MotionPolicy({ query, root: null }));
}

const MOTION = motionFor(false);
const STILL = motionFor(true);
const FAST = MOTION.fastMs;

const NOTHING: FadeInput = Object.freeze({
  hover: null,
  selection: Object.freeze([]),
  selecting: false,
  handle: null,
  guides: 0,
});

Deno.test("overlay fades: find rings fade in once, stay while matches change and drop with the search (#1914)", () => {
  const fades = new OverlayFades();
  const found = { ...NOTHING, find: true };
  assertEquals(fades.update(found, 1_000, MOTION), true);
  assertEquals(fades.findAlpha, 0);
  fades.update(found, 1_000 + FAST / 2, MOTION);
  assert(fades.findAlpha > 0 && fades.findAlpha < 1, `half way: ${fades.findAlpha}`);
  assertEquals(fades.update(found, 1_000 + FAST, MOTION), false);
  assertEquals(fades.findAlpha, 1);
  // Stepping to the next match, or retyping, is the same find: no new fade.
  assertEquals(fades.update(found, 3_000, MOTION), false);
  assertEquals(fades.findAlpha, 1);
  // No matches: nothing left to ring, so the alpha drops at once; the next search fades in again.
  fades.update(NOTHING, 4_000, MOTION);
  assertEquals(fades.findAlpha, 0);
  fades.update(found, 5_000, MOTION);
  assertEquals(fades.findAlpha, 0);
  fades.update(found, 5_000 + FAST, MOTION);
  assertEquals(fades.findAlpha, 1);
});

Deno.test("overlay fades: find rings land at once under reduced motion (#1914)", () => {
  const fades = new OverlayFades();
  fades.update({ ...NOTHING, find: true }, 0, STILL);
  fades.update({ ...NOTHING, find: true }, 1, STILL);
  assertEquals(fades.findAlpha, 1);
});

Deno.test("overlay fades: the hover line fades in over duration-fast and out on the same block", () => {
  const fades = new OverlayFades();
  assertEquals(fades.update({ ...NOTHING, hover: "a" }, 1_000, MOTION), true);
  assertEquals([fades.hovered, fades.hoverAlpha], ["a", 0]);
  fades.update({ ...NOTHING, hover: "a" }, 1_000 + FAST / 2, MOTION);
  const half = fades.hoverAlpha;
  assert(half > 0 && half < 1, `half way: ${half}`);
  assertEquals(fades.update({ ...NOTHING, hover: "a" }, 1_000 + FAST, MOTION), false);
  assertEquals(fades.hoverAlpha, 1);
  // The pointer leaves: the line stays on block a while it fades out, then goes.
  fades.update(NOTHING, 2_000, MOTION);
  assertEquals(fades.hovered, "a");
  fades.update(NOTHING, 2_000 + FAST / 2, MOTION);
  assert(fades.hoverAlpha < 1 && fades.hoverAlpha > 0);
  fades.update(NOTHING, 2_000 + FAST, MOTION);
  assertEquals([fades.hovered, fades.hoverAlpha], [null, 0]);
});

Deno.test("overlay fades: a hover interrupted mid fade turns back from where it is", () => {
  const fades = new OverlayFades();
  fades.update({ ...NOTHING, hover: "a" }, 0, MOTION);
  fades.update({ ...NOTHING, hover: "a" }, FAST / 2, MOTION);
  const reached = fades.hoverAlpha;
  fades.update(NOTHING, FAST / 2, MOTION);
  assertAlmostEquals(fades.hoverAlpha, reached, 1e-9, "no jump when it turns back");
  fades.update(NOTHING, FAST / 2 + 1, MOTION);
  assert(fades.hoverAlpha < reached, "and heads down from there");
});

Deno.test("overlay fades: a new block under the pointer draws its own line from nothing", () => {
  const fades = new OverlayFades();
  fades.update({ ...NOTHING, hover: "a" }, 0, MOTION);
  fades.update({ ...NOTHING, hover: "a" }, FAST, MOTION);
  fades.update({ ...NOTHING, hover: "b" }, FAST + 10, MOTION);
  assertEquals(fades.hovered, "b");
  assert(fades.hoverAlpha < 1);
});

Deno.test("overlay fades: reduced motion shows and hides the hover line at once", () => {
  const fades = new OverlayFades();
  assertEquals(fades.update({ ...NOTHING, hover: "a" }, 0, STILL), false);
  assertEquals(fades.hoverAlpha, 1);
  assertEquals(fades.update(NOTHING, 1, STILL), false);
  assertEquals([fades.hovered, fades.hoverAlpha], [null, 0]);
});

Deno.test("overlay fades: a new selection fades in; the same blocks in a new list do not", () => {
  const fades = new OverlayFades();
  const first = ["a", "b"];
  fades.update({ ...NOTHING, selection: first }, 0, MOTION);
  assertEquals(fades.selectionAlpha, 0);
  fades.update({ ...NOTHING, selection: first }, FAST, MOTION);
  assertEquals(fades.selectionAlpha, 1);
  // A patch hands the same blocks back in a new list: no second fade.
  fades.update({ ...NOTHING, selection: ["a", "b"] }, FAST + 1, MOTION);
  assertEquals(fades.selectionAlpha, 1);
  // Another selection fades in again.
  fades.update({ ...NOTHING, selection: ["c"] }, FAST + 2, MOTION);
  assertEquals(fades.selectionAlpha, 0);
});

Deno.test("overlay fades: a marquee's growing selection never fades in again as it grows", () => {
  const fades = new OverlayFades();
  for (let step = 1; step <= 20; step++) {
    const selection = Array.from({ length: step }, (_, index) => `block-${index}`);
    fades.update({ ...NOTHING, selection, selecting: true }, step, MOTION);
    assertEquals(fades.selectionAlpha, 1, `step ${step}`);
  }
  fades.update(NOTHING, 30, MOTION);
  assertEquals(fades.selectionAlpha, 0, "an empty selection shows nothing");
});

Deno.test("overlay fades: a handle grows under the pointer; reduced motion keeps its size", () => {
  const fades = new OverlayFades();
  fades.update({ ...NOTHING, handle: "se" }, 0, MOTION);
  assertEquals([fades.handle, fades.handleGrowth], ["se", 0]);
  fades.update({ ...NOTHING, handle: "se" }, FAST, MOTION);
  assertEquals(fades.handleGrowth, 1);
  fades.update({ ...NOTHING, handle: "nw" }, FAST + 1, MOTION);
  assertEquals([fades.handle, fades.handleGrowth], ["nw", 0], "another handle grows from rest");
  fades.update(NOTHING, FAST + 2, MOTION);
  assertEquals(fades.handle, null);
  const still = new OverlayFades();
  still.update({ ...NOTHING, handle: "se" }, 0, STILL);
  assertEquals([still.handle, still.handleGrowth], ["se", 0], "named, so its edge turns blue");
});

Deno.test("overlay fades: guides fade in, then pulse down to 0.6 and back once on a snap", () => {
  const fades = new OverlayFades();
  fades.update({ ...NOTHING, guides: 5 }, 0, MOTION);
  assertEquals(fades.guideAlpha, 0);
  fades.update({ ...NOTHING, guides: 5 }, FAST, MOTION);
  assertEquals(fades.guideAlpha, 1);
  // The guides change while shown: a snap.
  assertEquals(fades.update({ ...NOTHING, guides: 9 }, 1_000, MOTION), true, "the pulse runs");
  fades.update({ ...NOTHING, guides: 9 }, 1_000 + FAST / 2, MOTION);
  assertAlmostEquals(fades.guideAlpha, GUIDE_PULSE_LOW, 1e-9, "lowest at the middle");
  fades.update({ ...NOTHING, guides: 9 }, 1_000 + FAST, MOTION);
  assertEquals(fades.guideAlpha, 1, "back once its time is up");
  fades.update(NOTHING, 2_000, MOTION);
  assertEquals(fades.guideAlpha, 0, "guides that go are gone at once");
});

Deno.test("overlay fades: reduced motion shows guides at once with no pulse", () => {
  const fades = new OverlayFades();
  fades.update({ ...NOTHING, guides: 5 }, 0, STILL);
  assertEquals(fades.guideAlpha, 1);
  assertEquals(fades.update({ ...NOTHING, guides: 6 }, 1, STILL), false);
  assertEquals(fades.guideAlpha, 1);
});

Deno.test("overlay fades: a broken clock never draws a value outside 0 to 1", () => {
  for (const now of NUMERIC_EDGES) {
    const fades = new OverlayFades();
    fades.update({ ...NOTHING, hover: "a", selection: ["a"], handle: "n", guides: 3 }, 0, MOTION);
    fades.update({ ...NOTHING, hover: "a", selection: ["a"], handle: "n", guides: 4 }, now, MOTION);
    for (const value of [fades.hoverAlpha, fades.selectionAlpha, fades.handleGrowth]) {
      assert(value >= 0 && value <= 1, `now ${now}: ${value}`);
    }
    assert(fades.guideAlpha >= 0 && fades.guideAlpha <= 1, `guides at ${now}`);
  }
});

Deno.test("overlay fades: block ids that are prototype names are only names", () => {
  const fades = new OverlayFades();
  for (const id of PROTOTYPE_WORDS) {
    fades.update({ ...NOTHING, hover: id, selection: [id] }, 0, MOTION);
    assertEquals(fades.hovered, id);
  }
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("overlay fades: selecting all of 10,000 blocks fades once and costs one comparison", () => {
  const fades = new OverlayFades();
  const all = Array.from({ length: 10_000 }, (_, index) => `block-${index}`);
  const started = performance.now();
  fades.update({ ...NOTHING, selection: all }, 0, MOTION);
  for (let frame = 1; frame <= 120; frame++) {
    fades.update({ ...NOTHING, selection: all }, frame * 8, MOTION);
  }
  assertEquals(fades.selectionAlpha, 1);
  assertFasterThan(
    performance.now() - started,
    50,
    "120 frames of a 10,000 block selection are cheap",
  );
});

Deno.test("overlay fades: a fade steps from where it is and lands on its target", () => {
  const fade = new Fade();
  fade.toward(1, 0);
  fade.step(FAST / 2, FAST, MOTION);
  const middle = fade.value;
  fade.toward(1, 999);
  fade.step(FAST, FAST, MOTION);
  assertEquals(fade.value, 1, "heading the same way again keeps its start");
  assert(middle > 0 && middle < 1);
  fade.jump(0.25);
  assertEquals([fade.value, fade.target], [0.25, 0.25]);
});

Deno.test("guide key: the same guides give the same number, any move another, none 0", () => {
  const first = { axis: "x" as const, position: 100 };
  const second = { axis: "y" as const, position: 40.5 };
  const guides = [first, second];
  assertEquals(guideKey([]), 0);
  assertEquals(guideKey(guides), guideKey(guides.map((guide) => ({ ...guide }))));
  assert(guideKey(guides) !== guideKey([{ ...first, position: 101 }, second]));
  assert(guideKey(guides) !== guideKey([{ ...first, axis: "y" as const }, second]));
  assert(guideKey(guides) !== 0);
  for (const position of NUMERIC_EDGES) {
    assert(Number.isInteger(guideKey([{ axis: "x", position }])), `position ${position}`);
  }
});

Deno.test("guide key: a same-size mark changes the key, so a resize that lands on a size pulses (#1818)", () => {
  const sizes = [{ axis: "x" as const, size: 100 }];
  assert(guideKey([], sizes) !== 0);
  assert(guideKey([], sizes) !== guideKey([], [{ axis: "x", size: 101 }]));
  assert(guideKey([], sizes) !== guideKey([], [{ axis: "y", size: 100 }]));
  assertEquals(guideKey([], []), 0);
  for (const size of NUMERIC_EDGES) {
    assert(Number.isInteger(guideKey([], [{ axis: "x", size }])), `size ${size}`);
  }
});

Deno.test("overlay fades: a connection dot grows and a ghost fades in; reduced motion does neither", () => {
  const fades = new OverlayFades();
  fades.update({ ...NOTHING, dot: "a\ntop", ghost: true }, 0, MOTION);
  assertEquals([fades.dotGrowth, fades.ghostAlpha], [0, 0]);
  fades.update({ ...NOTHING, dot: "a\ntop", ghost: true }, FAST, MOTION);
  assertEquals([fades.dotGrowth, fades.ghostAlpha], [1, 1]);
  fades.update({ ...NOTHING, dot: "a\nleft", ghost: false }, FAST + 1, MOTION);
  assertEquals(
    [fades.dotGrowth, fades.ghostAlpha],
    [0, 0],
    "another dot grows from rest; the ghost goes",
  );
  const still = new OverlayFades();
  still.update({ ...NOTHING, dot: "a\ntop", ghost: true }, 0, STILL);
  assertEquals([still.dotGrowth, still.ghostAlpha], [0, 1], "no growth, the ghost at once");
});
