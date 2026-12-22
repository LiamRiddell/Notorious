/**
 * @module
 * A frame's contents fading when it hides them or shows them again (contentGhosts.ts, #2478):
 * from whole to nothing over `duration-swap` on `ease-standard`, the other way when shown, back
 * from where they are when toggled mid-fade, at once under reduced motion, never more than
 * MOST_GHOSTS at a time. Boundary: a clock stepping back, one that is no number. Hostile: ids named
 * like inherited properties, thousands at once.
 */
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MotionPolicy } from "@notorious/ui/motion";
import { sceneMotion } from "../src/canvasMotion.ts";
import { ContentGhosts, MOST_GHOSTS } from "../src/contentGhosts.ts";

/**
 * A motion whose curve is the straight line, so a ghost's opacity is its share of the time.
 */
const MOTION = { swapMs: 200, standard: (progress: number) => progress };
const NOTHING = () => {};

/**
 * The scene's own motion, over a system that asks for reduced motion or not.
 */
function motionFor(reduced: boolean) {
  const query = { matches: reduced, addEventListener: () => {}, removeEventListener: () => {} };
  return sceneMotion(new MotionPolicy({ query, root: null }));
}

Deno.test("ghosts: contents a frame hides fade from whole to nothing, then are gone", () => {
  const ghosts = new ContentGhosts();
  assert(ghosts.start("a", 0, 1_000, MOTION));
  assertEquals(ghosts.alphaOf("a", 1_000, MOTION), 1);
  assertAlmostEquals(ghosts.alphaOf("a", 1_100, MOTION), 0.5);
  const touched: string[] = [];
  const middle = ghosts.step(1_100, MOTION, (id) => touched.push(id));
  assertEquals([middle.landed, [...middle.gone], touched], [[], [], ["a"]]);
  const end = ghosts.step(1_200, MOTION, NOTHING);
  assertEquals([end.landed, [...end.gone], ghosts.size], [["a"], ["a"], 0]);
  assertEquals(ghosts.alphaOf("a", 1_300, MOTION), 1, "a block that is no ghost is whole");
});

Deno.test("ghosts: contents a frame shows again fade in, and land whole, not gone", () => {
  const ghosts = new ContentGhosts();
  assert(ghosts.start("a", 1, 0, MOTION));
  assertEquals(ghosts.alphaOf("a", 0, MOTION), 0);
  assertAlmostEquals(ghosts.alphaOf("a", 50, MOTION), 0.25);
  ghosts.step(100, MOTION, NOTHING);
  const end = ghosts.step(200, MOTION, NOTHING);
  assertEquals([end.landed, [...end.gone]], [["a"], []]);
});

Deno.test("ghosts: toggled again mid-fade, a block fades back from the opacity it is at", () => {
  const ghosts = new ContentGhosts();
  ghosts.start("a", 0, 0, MOTION);
  assertAlmostEquals(ghosts.alphaOf("a", 100, MOTION), 0.5);
  ghosts.start("a", 1, 100, MOTION);
  assertAlmostEquals(ghosts.alphaOf("a", 100, MOTION), 0.5);
  assertAlmostEquals(ghosts.alphaOf("a", 150, MOTION), 0.5 + 0.5 * 0.25);
  assertEquals(ghosts.size, 1);
  // The first fade's end does not land it: the second runs its own time.
  ghosts.step(150, MOTION, NOTHING);
  assertEquals(ghosts.step(200, MOTION, NOTHING).landed, []);
  assertEquals(ghosts.step(300, MOTION, NOTHING).landed, ["a"]);
});

Deno.test("ghosts: boundary: a clock that stepped back draws the start, one that is no number the end", () => {
  const ghosts = new ContentGhosts();
  ghosts.start("a", 0, 500, MOTION);
  assertEquals(ghosts.alphaOf("a", 0, MOTION), 1);
  assertEquals(ghosts.alphaOf("a", Number.NaN, MOTION), 0);
  assertFalse(ghosts.start("b", 0, Number.NaN, MOTION));
  assertFalse(ghosts.has("b"));
});

Deno.test("ghosts: reduced motion has no ghosts, so contents leave and return at once", () => {
  const still = motionFor(true);
  const ghosts = new ContentGhosts();
  assertFalse(ghosts.start("a", 0, 0, still));
  assertFalse(ghosts.start("a", 1, 0, still));
  assertEquals(ghosts.size, 0);
  const moving = motionFor(false);
  assertEquals(moving.swapMs > 0, true);
  assert(ghosts.start("a", 0, 0, moving));
});

Deno.test("ghosts: the kit's motion fades over duration-swap on ease-standard", () => {
  const motion = motionFor(false);
  const ghosts = new ContentGhosts();
  ghosts.start("a", 0, 0, motion);
  assertAlmostEquals(ghosts.alphaOf("a", motion.swapMs / 2, motion), 1 - motion.standard(0.5));
  ghosts.step(motion.swapMs / 2, motion, NOTHING);
  assertEquals(ghosts.step(motion.swapMs - 1, motion, NOTHING).landed, []);
  assertEquals(ghosts.step(motion.swapMs, motion, NOTHING).landed, ["a"]);
});

Deno.test("ghosts: a change that would leave more than MOST_GHOSTS ghosts ghosts none, all or nothing", () => {
  const ghosts = new ContentGhosts();
  const ids = Array.from({ length: MOST_GHOSTS + 1 }, (_unused, at) => `n${at}`);
  const undrawn: string[] = [];
  assertFalse(ghosts.change([], ids, 0, MOTION, (id) => undrawn.push(id)));
  // Not one fades, and every hidden block is told to go at once: no half faded, half popped picture.
  assertEquals([ghosts.size, undrawn.length], [0, MOST_GHOSTS + 1]);
  // Exactly the cap fades, all of it, and a second change on top that would pass it fades none.
  const full = ids.slice(0, MOST_GHOSTS);
  assert(ghosts.change([], full, 0, MOTION, () => {}));
  assertEquals(ghosts.size, MOST_GHOSTS);
  const late: string[] = [];
  assertFalse(ghosts.change([], ["late"], 5, MOTION, (id) => late.push(id)));
  assertEquals(late, ["late"]);
  ghosts.step(100, MOTION, NOTHING);
  const before = performance.now();
  assertEquals(ghosts.step(200, MOTION, NOTHING).landed.length, MOST_GHOSTS);
  assertFasterThan(performance.now() - before, 50, "the time limit");
});

Deno.test("ghosts: a change fades the shown in and the hidden out together, or none under reduced motion", () => {
  const ghosts = new ContentGhosts();
  const none: string[] = [];
  assert(ghosts.change(["in"], ["out"], 0, MOTION, (id) => none.push(id)));
  assertEquals([ghosts.alphaOf("in", 0, MOTION), ghosts.alphaOf("out", 0, MOTION)], [0, 1]);
  assertEquals(none, []);
  const still = new ContentGhosts();
  assertFalse(still.change(["in"], ["out"], 0, motionFor(true), (id) => none.push(id)));
  assertEquals([still.size, none], [0, ["out"]]);
});

Deno.test("ghosts: a ghost keeps the stacking it had in the index, until its fade ends", () => {
  const ghosts = new ContentGhosts();
  ghosts.remember("a", 41);
  // Remembered but no ghost: nothing is read.
  assertEquals(ghosts.stackOf("a"), undefined);
  ghosts.start("a", 0, 0, MOTION);
  assertEquals(ghosts.stackOf("a"), 41);
  ghosts.remember("b", undefined);
  ghosts.start("b", 0, 0, MOTION);
  assertEquals(ghosts.stackOf("b"), undefined);
  ghosts.step(100, MOTION, NOTHING);
  ghosts.step(200, MOTION, NOTHING);
  assertEquals([ghosts.stackOf("a"), ghosts.size], [undefined, 0]);
  // A change that is refused forgets what it was told to remember.
  ghosts.remember("c", 7);
  ghosts.change([], ["c"], 0, motionFor(true), () => {});
  ghosts.start("c", 0, 0, MOTION);
  assertEquals(ghosts.stackOf("c"), undefined);
});

Deno.test("ghosts: the visible set gains every ghost, and the caller's own set is the answer", () => {
  const ghosts = new ContentGhosts();
  const visible = new Set(["a", "b"]);
  assert(ghosts.within(visible) === visible);
  assertEquals([...visible].sort(), ["a", "b"]);
  ghosts.start("c", 0, 0, MOTION);
  const all = ghosts.within(visible);
  assert(all === visible, "nothing is copied");
  assertEquals([...all].sort(), ["a", "b", "c"]);
});

Deno.test("ghosts: a card ghost is drawn in the card layer's words, and keeps an enter it is in", () => {
  const ghosts = new ContentGhosts();
  const entering = { alpha: 0.5, scale: 0.98 };
  assertEquals(ghosts.lookOf("a", 0, MOTION, entering), entering);
  assertEquals(ghosts.lookOf("a", 0, MOTION, undefined), undefined);
  ghosts.start("a", 0, 0, MOTION);
  assertEquals(ghosts.lookOf("a", 100, MOTION, undefined), { alpha: 0.5, scale: 1 });
  assertEquals(ghosts.lookOf("a", 100, MOTION, entering), { alpha: 0.25, scale: 0.98 });
});

Deno.test("ghosts: drop and clear end the fades, and ids named like inherited properties are ordinary", async () => {
  await expectPrototypeUntouched(() => {
    const ghosts = new ContentGhosts();
    for (const word of PROTOTYPE_WORDS) ghosts.start(word, 0, 0, MOTION);
    assertEquals(ghosts.size, PROTOTYPE_WORDS.length);
    ghosts.drop(PROTOTYPE_WORDS[0] ?? "");
    assertEquals(ghosts.size, PROTOTYPE_WORDS.length - 1);
    ghosts.step(100, MOTION, NOTHING);
    assertEquals([...ghosts.step(200, MOTION, NOTHING).gone].length, PROTOTYPE_WORDS.length - 1);
    ghosts.start("a", 0, 0, MOTION);
    ghosts.clear();
    assertEquals(ghosts.size, 0);
  });
});

Deno.test("ghosts: a fade out says why it ended, so a removed block's picture can be let go (#3031)", () => {
  const ghosts = new ContentGhosts();
  assertEquals(ghosts.start("hid", 0, 0, MOTION), true);
  assertEquals(ghosts.start("gone", 0, 0, MOTION, "removed"), true);
  assertEquals(ghosts.start("back", 1, 0, MOTION), true);
  ghosts.step(100, MOTION, NOTHING);
  const end = ghosts.step(200, MOTION, NOTHING);
  assertEquals([...end.gone].sort(), ["gone", "hid"]);
  assertEquals([ghosts.endedAs("hid"), ghosts.endedAs("gone")], ["hidden", "removed"]);
  // A block that faded in, and one never seen, ended as nothing.
  assertEquals([ghosts.endedAs("back"), ghosts.endedAs("nobody")], [undefined, undefined]);
  // The answer belongs to the last step alone, and prototype words are no ids.
  const next = ghosts.step(300, MOTION, NOTHING);
  assertEquals([...next.gone], []);
  assertEquals(ghosts.endedAs("gone"), undefined);
  for (const word of ["__proto__", "constructor", "toString"]) {
    assertEquals(ghosts.endedAs(word), undefined, word);
  }
});

Deno.test("ghosts: a frame longer than the fade cannot skip it, the first frame still draws it (#3744)", () => {
  const ghosts = new ContentGhosts();
  assert(ghosts.start("a", 0, 1_000, MOTION, "removed"));
  const first = ghosts.step(2_000, MOTION, NOTHING);
  assertEquals([first.landed, [...first.gone], ghosts.size], [[], [], 1]);
  const drawn = ghosts.alphaOf("a", 2_000, MOTION);
  assert(drawn > 0 && drawn < 1, `the first frame draws a part of the fade (${drawn})`);
  const second = ghosts.step(2_016, MOTION, NOTHING);
  assertEquals(second.landed, [], "the fade goes on at the rate of the clock after the long frame");
  const end = ghosts.step(2_300, MOTION, NOTHING);
  assertEquals([end.landed, [...end.gone], ghosts.endedAs("a")], [["a"], ["a"], "removed"]);
});

Deno.test("ghosts: a frame paused while the tab is hidden, an hour long, still fades after it", () => {
  const ghosts = new ContentGhosts();
  ghosts.start("a", 0, 0, MOTION);
  assertEquals(ghosts.step(3_600_000, MOTION, NOTHING).landed, []);
  assertEquals(ghosts.step(3_600_050, MOTION, NOTHING).landed, [], "it is not done 50 ms on");
  assertEquals(ghosts.step(3_600_300, MOTION, NOTHING).landed, ["a"]);
});

Deno.test("ghosts: many removals at once all survive one long frame and all land together", () => {
  const ghosts = new ContentGhosts();
  const ids = Array.from({ length: MOST_GHOSTS }, (_, index) => `b${index}`);
  for (const id of ids) assert(ghosts.start(id, 0, 500, MOTION, "removed"));
  assertEquals(ghosts.step(5_000, MOTION, NOTHING).landed, []);
  assertEquals(ghosts.size, MOST_GHOSTS);
  assertEquals(ghosts.step(5_250, MOTION, NOTHING).landed.length, MOST_GHOSTS);
});

Deno.test("ghosts: a removal undone mid-fade after a long frame fades back from where it is", () => {
  const ghosts = new ContentGhosts();
  ghosts.start("a", 0, 0, MOTION, "removed");
  ghosts.step(1_000, MOTION, NOTHING);
  const share = ghosts.alphaOf("a", 1_000, MOTION);
  assert(ghosts.start("a", 1, 1_000, MOTION));
  assertAlmostEquals(ghosts.alphaOf("a", 1_000, MOTION), share);
  assertEquals(ghosts.step(1_300, MOTION, NOTHING).gone.size, 0, "it came back, it is not gone");
});

Deno.test("ghosts: steady frames and a clock that steps back or is no number change nothing", () => {
  const ghosts = new ContentGhosts();
  ghosts.start("a", 0, 1_000, MOTION);
  ghosts.step(1_016, MOTION, NOTHING);
  assertAlmostEquals(ghosts.alphaOf("a", 1_100, MOTION), 0.5);
  ghosts.step(900, MOTION, NOTHING);
  assertAlmostEquals(ghosts.alphaOf("a", 1_100, MOTION), 0.5);
  assertEquals(ghosts.step(Number.NaN, MOTION, NOTHING).landed, ["a"]);
});
