/**
 * The scene's side of picking paper up (blockPickUps.ts, #1820): only paper that is moved, not
 * resized, is held; it rises on the scene's motion and the kit card's look is `scale-pickup` at the
 * top; a drag let go settles; reduced motion keeps the card's size; the motion is made once, not
 * per frame. Hostile: a preview that holds ids named like prototype words, a motion changed under it.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MotionPolicy, SCALE } from "@notorious/ui/motion";
import { BlockPickUps } from "../src/blockPickUps.ts";
import { sceneMotion } from "../src/canvasMotion.ts";
import type { PreviewPlace } from "../src/inputHost.ts";

/**
 * A scene's motion with nothing reduced: `duration-fast` to rise, `duration-base` to settle.
 */
const MOTION = motionWith(false);

/**
 * The scene's motion with reduced motion on or off.
 */
function motionWith(reduced: boolean) {
  const query = { matches: reduced, addEventListener: () => {}, removeEventListener: () => {} };
  return sceneMotion(new MotionPolicy({ query, root: null }));
}

/**
 * A preview of blocks at places the size of a 200 by 160 block, `moved` ids of which are the same
 * size (moved) and the rest larger (resized).
 */
function preview(moved: readonly string[], resized: readonly string[] = []) {
  const places = new Map<string, PreviewPlace>();
  for (const id of moved) places.set(id, { x: 5, y: 5, w: 200, h: 160 });
  for (const id of resized) places.set(id, { x: 5, y: 5, w: 260, h: 160 });
  return places;
}

/**
 * Pick ups that hold the blocks whose id starts with `p` (paper) at their size, 200 by 160.
 */
function pickUps(touched: string[] = []): BlockPickUps {
  return new BlockPickUps(
    (id, place) => id.startsWith("p") && place.w === 200 && place.h === 160,
    (id) => void touched.push(id),
  );
}

Deno.test("block pick ups: paper that is moved rises to scale-pickup, over duration-fast", () => {
  const touched: string[] = [];
  const up = pickUps(touched);
  assert(up.frame(preview(["p1"]), 0, MOTION), "rising");
  assertEquals(up.look("p1", 0, MOTION), undefined, "at the start it is whole");
  const half = up.look("p1", MOTION.fastMs / 2, MOTION);
  assert(half !== undefined && half.scale > 1 && half.scale < SCALE["scale-pickup"]);
  assertEquals(half.alpha, 1);
  const top = up.look("p1", MOTION.fastMs, MOTION);
  assertAlmostEquals(top?.scale ?? 0, SCALE["scale-pickup"]);
  assert(touched.includes("p1"), "the block is drawn again");
});

Deno.test("block pick ups: a block resized, or not paper, is not picked up", () => {
  const up = pickUps();
  up.frame(preview(["x1"], ["p2"]), 0, MOTION);
  assertEquals(up.size, 0);
  assertEquals(up.look("x1", 1_000, MOTION), undefined);
  assertEquals(up.look("p2", 1_000, MOTION), undefined);
});

Deno.test("block pick ups: let go, the block settles over duration-base and then rests", () => {
  const up = pickUps();
  up.frame(preview(["p1"]), 0, MOTION);
  up.frame(preview(["p1"]), 1_000, MOTION);
  assertAlmostEquals(up.look("p1", 1_000, MOTION)?.scale ?? 0, SCALE["scale-pickup"]);
  up.frame(null, 1_000, MOTION);
  const mid = up.look("p1", 1_000 + MOTION.baseMs / 2, MOTION);
  assert(mid !== undefined && mid.scale > 1 && mid.scale < SCALE["scale-pickup"]);
  assert(up.frame(null, 1_000 + MOTION.baseMs - 1, MOTION), "still settling");
  up.frame(null, 1_000 + MOTION.baseMs + 50, MOTION);
  assertEquals(up.look("p1", 1_000 + MOTION.baseMs + 50, MOTION), undefined);
});

Deno.test("block pick ups: with motion reduced the card keeps its size", () => {
  const reduced = motionWith(true);
  const up = pickUps();
  up.frame(preview(["p1"]), 0, reduced);
  assertEquals(up.look("p1", 10_000, reduced), undefined);
});

Deno.test("block pick ups: ids named like prototype words are held as plain ids", () => {
  const up = new BlockPickUps(() => true, () => {});
  up.frame(preview(PROTOTYPE_WORDS), 0, MOTION);
  assertEquals(up.size, PROTOTYPE_WORDS.length);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("block pick ups: the same preview again changes nothing", () => {
  const up = pickUps();
  const same = preview(["p1"]);
  up.frame(same, 0, MOTION);
  up.frame(same, 50, MOTION);
  assertEquals(up.size, 1);
});
