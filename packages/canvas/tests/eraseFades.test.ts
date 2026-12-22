/**
 * The drawings under the eraser fading to the dim and back (eraseFades.ts, #1827): a marked drawing
 * fades over `duration-fast` on the standard curve, one the eraser stops marking fades back from
 * where it is, reduced motion is at once, a swipe past the most is at once, a clock that is no
 * number or steps back is read safely, and a step lists every drawing to draw again. Hostile:
 * prototype words as ids, a dim that is no number.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { dimmedByFind, EraseFades, type FadeMotion, MOST_FADING } from "../src/eraseFades.ts";

/**
 * A motion of 100 ms on a straight curve, and the same with motion reduced.
 */
const MOTION: FadeMotion = { fastMs: 100, standard: (progress) => progress };
const REDUCED: FadeMotion = { fastMs: 0, standard: (progress) => progress };

/**
 * The opacity of `id` at `now` with the dim at 0.3 and nothing the find bar dims.
 */
function alpha(fades: EraseFades, id: string, now: number, motion = MOTION): number {
  return fades.alphaOf(id, false, now, 0.3, motion);
}

Deno.test("erase fades: a drawing nobody marked is whole", () => {
  const fades = new EraseFades();
  assertEquals(alpha(fades, "a", 0), 1);
  assertEquals(fades.size, 0);
  assert(!fades.has("a"));
});

Deno.test("erase fades: a marked drawing fades to the dim over the motion and stays there", () => {
  const fades = new EraseFades();
  fades.mark(["a"], 1_000, MOTION);
  assertEquals(alpha(fades, "a", 1_000), 1);
  assertAlmostEquals(alpha(fades, "a", 1_050), 0.65);
  assertAlmostEquals(alpha(fades, "a", 1_100), 0.3);
  assertAlmostEquals(alpha(fades, "a", 5_000), 0.3);
  assertEquals(fades.size, 1);
  const touched: string[] = [];
  fades.step(1_050, MOTION, (id) => touched.push(id));
  assertEquals(touched, ["a"]);
  assertEquals(fades.size, 1);
  fades.step(1_100, MOTION, () => {});
  assertEquals(fades.size, 0, "settled, the fade ends and the drawing stays marked");
  assert(fades.has("a"));
  assertAlmostEquals(alpha(fades, "a", 9_000), 0.3);
});

Deno.test("erase fades: a drawing the eraser leaves fades back from where it was", () => {
  const fades = new EraseFades();
  fades.mark(["a"], 0, MOTION);
  // Left half way down, it goes back up from there, not from the dim.
  fades.mark([], 50, MOTION);
  assertAlmostEquals(alpha(fades, "a", 50), 0.65);
  assertAlmostEquals(alpha(fades, "a", 100), 0.825);
  assertAlmostEquals(alpha(fades, "a", 150), 1);
  fades.step(150, MOTION, () => {});
  assert(!fades.has("a"), "whole again, it is no longer marked");
  assertEquals(alpha(fades, "a", 200), 1);
});

Deno.test("erase fades: let go whole after a settled mark fades from the dim", () => {
  const fades = new EraseFades();
  fades.mark(["a", "b"], 0, MOTION);
  fades.step(500, MOTION, () => {});
  fades.mark(["b"], 1_000, MOTION);
  assertAlmostEquals(alpha(fades, "a", 1_000), 0.3);
  assertAlmostEquals(alpha(fades, "a", 1_050), 0.65);
  assertAlmostEquals(alpha(fades, "b", 1_050), 0.3);
});

Deno.test("erase fades: reduced motion is at once, both ways", () => {
  const fades = new EraseFades();
  fades.mark(["a"], 0, REDUCED);
  assertEquals(fades.size, 0);
  assertAlmostEquals(alpha(fades, "a", 0, REDUCED), 0.3);
  fades.mark([], 10, REDUCED);
  assertEquals(alpha(fades, "a", 10, REDUCED), 1);
  assert(!fades.has("a"));
});

Deno.test("erase fades: a swipe past the most fades the first and changes the rest at once", () => {
  const fades = new EraseFades();
  const ids = Array.from({ length: MOST_FADING + 50 }, (_, index) => `d${index}`);
  fades.mark(ids, 0, MOTION);
  assertEquals(fades.size, MOST_FADING);
  assertAlmostEquals(
    alpha(fades, `d${MOST_FADING + 10}`, 0),
    0.3,
    1e-9,
    "past the most, dim at once",
  );
  assertEquals(alpha(fades, "d0", 0), 1, "inside the most, it starts whole");
});

Deno.test("erase fades: a clock that is no number or steps back never throws or leaves the range", () => {
  const fades = new EraseFades();
  fades.mark(["a"], 100, MOTION);
  for (const now of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 99]) {
    const shown = alpha(fades, "a", now);
    assert(shown >= 0.3 && shown <= 1, `${now}: ${shown}`);
  }
  fades.mark(["b"], Number.NaN, MOTION);
  assertEquals(fades.has("b"), true);
  assertAlmostEquals(alpha(fades, "b", 0), 0.3);
});

Deno.test("erase fades: a dim that is no number reads as whole, and a curve that is no number as its end", () => {
  const fades = new EraseFades();
  fades.mark(["a"], 0, { fastMs: 100, standard: () => Number.NaN });
  assertEquals(fades.alphaOf("a", false, 50, Number.NaN, MOTION), 1);
  assertAlmostEquals(
    fades.alphaOf("a", false, 50, 0.3, { fastMs: 100, standard: () => Number.NaN }),
    0.3,
  );
});

Deno.test("erase fades: the find bar's dim holds a drawing at most as bright as the dim", () => {
  const fades = new EraseFades();
  assertEquals(fades.alphaOf("a", true, 0, 0.3, MOTION), 0.3);
  assertEquals(fades.alphaOf("a", false, 0, 0.3, MOTION), 1);
  fades.mark(["a"], 0, MOTION);
  assertAlmostEquals(fades.alphaOf("a", true, 100, 0.3, MOTION), 0.3);
});

Deno.test("erase fades: hostile: prototype words as ids are ordinary ids", () => {
  const fades = new EraseFades();
  fades.mark(PROTOTYPE_WORDS, 0, MOTION);
  for (const word of PROTOTYPE_WORDS) assertAlmostEquals(alpha(fades, word, 100), 0.3);
  assertEquals(alpha(fades, "other", 100), 1);
  assertEquals(Object.keys({}).length, 0, "no prototype touched");
});

Deno.test("dimmed by find: a highlight or a found set dims what it leaves out", () => {
  const found = { ids: new Set(["a"]) };
  assert(!dimmedByFind(null, null, "a"));
  assert(!dimmedByFind(null, found, "a"));
  assert(dimmedByFind(null, found, "b"));
  assert(dimmedByFind(new Set(["x"]), null, "a"));
  assert(!dimmedByFind(new Set(["a"]), found, "a"));
});
