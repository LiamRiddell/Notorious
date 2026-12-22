/**
 * @module
 * The blocks the board removed that are still drawn while they fade out (departedBlocks.ts, #3031):
 * a removal that departs all of its drawn blocks or none, a block kept as it was drawn and let go
 * once its fade ends, one that comes back fading in from where it was, and none at all under
 * reduced motion, far out or on a clock that is no number. Hostile: ids named like inherited
 * properties, a removal of thousands.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { ContentGhosts, MOST_GHOSTS } from "../src/contentGhosts.ts";
import { DepartedBlocks } from "../src/departedBlocks.ts";

const MOTION = { swapMs: 200, standard: (progress: number) => progress };
const NOTHING = () => {};

/**
 * A block with only the fields a departure reads.
 */
function block(id: string): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

const everyBlock = () => true;

Deno.test("departed: a removed block stays drawn as it was and fades out, then is let go", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  const last = block("a");
  const leaving = departed.choose(["a"], everyBlock, ghosts, MOTION, 1_000, true);
  assertEquals([...leaving], ["a"]);
  assert(departed.depart(last, 3, ghosts, MOTION, 1_000));
  assertEquals([departed.get("a"), departed.size, ghosts.stackOf("a")], [last, 1, 3]);
  assertAlmostEquals(ghosts.alphaOf("a", 1_100, MOTION), 0.5);
  ghosts.step(1_100, MOTION, NOTHING);
  const end = ghosts.step(1_200, MOTION, NOTHING);
  assertEquals([...end.gone], ["a"]);
  assertEquals(ghosts.endedAs("a"), "removed");
  assert(departed.drop("a"));
  assertEquals([departed.get("a"), departed.size], [undefined, 0]);
  assertFalse(departed.drop("a"), "a second let go has nothing to let go");
});

Deno.test("departed: only the blocks drawn on screen depart, all of them or none", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  const onScreen = (id: string) => id !== "off";
  assertEquals(
    [...departed.choose(["a", "off", "b"], onScreen, ghosts, MOTION, 0, true)],
    ["a", "b"],
  );
  // Past the most ghosts at once, none depart: no half faded, half gone removal.
  const many = Array.from({ length: MOST_GHOSTS + 1 }, (_, index) => `b${index}`);
  assertEquals(departed.choose(many, everyBlock, ghosts, MOTION, 0, true).size, 0);
  const exact = many.slice(0, MOST_GHOSTS);
  assertEquals(departed.choose(exact, everyBlock, ghosts, MOTION, 0, true).size, MOST_GHOSTS);
  // Ghosts already fading count against the same limit.
  ghosts.start("busy", 0, 0, MOTION);
  assertEquals(departed.choose(exact, everyBlock, ghosts, MOTION, 0, true).size, 0);
});

Deno.test("departed: reduced motion, far out, no clock and no blocks depart nothing", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  const reduced = { swapMs: 0, standard: MOTION.standard };
  assertEquals(departed.choose(["a"], everyBlock, ghosts, reduced, 0, true).size, 0);
  assertEquals(departed.choose(["a"], everyBlock, ghosts, MOTION, 0, false).size, 0);
  assertEquals(departed.choose(["a"], everyBlock, ghosts, MOTION, Number.NaN, true).size, 0);
  assertEquals(departed.choose([], everyBlock, ghosts, MOTION, 0, true).size, 0);
  assertFalse(departed.depart(block("a"), 0, ghosts, reduced, 0), "a block that cannot fade goes");
  assertEquals(departed.size, 0);
});

Deno.test("departed: a block that comes back mid-fade fades in from where it is, and nothing is left", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  departed.depart(block("a"), 0, ghosts, MOTION, 0);
  assertAlmostEquals(ghosts.alphaOf("a", 100, MOTION), 0.5);
  // The undo: the board has it again, so it is no longer departed and fades back in.
  assert(departed.drop("a"));
  ghosts.start("a", 1, 100, MOTION);
  assertAlmostEquals(ghosts.alphaOf("a", 100, MOTION), 0.5);
  assertAlmostEquals(ghosts.alphaOf("a", 150, MOTION), 0.625);
  ghosts.step(200, MOTION, NOTHING);
  const end = ghosts.step(300, MOTION, NOTHING);
  assertEquals([end.landed, [...end.gone], departed.size, ghosts.size], [["a"], [], 0, 0]);
  assertEquals(ghosts.endedAs("a"), undefined, "a block that came back did not end as removed");
});

Deno.test("departed: a load lets every one go", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  for (const id of ["a", "b", "c"]) departed.depart(block(id), 0, ghosts, MOTION, 0);
  assertEquals(departed.size, 3);
  assertEquals(departed.clear(), ["a", "b", "c"]);
  assertEquals([departed.size, departed.get("a"), departed.clear()], [0, undefined, []]);
});

Deno.test("departed: ids named like inherited properties are plain ids", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      departed.depart(block(word), 0, ghosts, MOTION, 0);
      assertEquals(departed.get(word)?.id, word);
    }
    assertEquals(departed.get("hasOwnProperty")?.id, "hasOwnProperty");
    for (const word of PROTOTYPE_WORDS) assert(departed.drop(word));
    assertEquals(departed.size, 0);
  });
});

Deno.test("departed: a removal of thousands departs none and costs nothing to keep", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  const thousands = Array.from({ length: 5_000 }, (_, index) => `b${index}`);
  assertEquals(departed.choose(thousands, everyBlock, ghosts, MOTION, 0, true).size, 0);
  assertEquals([departed.size, ghosts.size], [0, 0]);
});

Deno.test("departed: a block removed while it already fades goes on from its share, not whole", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  // A frame hides it: it fades out, half way at 100 ms.
  ghosts.start("a", 0, 0, MOTION);
  ghosts.remember("a", 4);
  assertAlmostEquals(ghosts.alphaOf("a", 100, MOTION), 0.5);
  // The board removes it then; the fade must not jump back to whole.
  assert(departed.depart(block("a"), undefined, ghosts, MOTION, 100));
  assertAlmostEquals(ghosts.alphaOf("a", 100, MOTION), 0.5);
  assertAlmostEquals(ghosts.alphaOf("a", 200, MOTION), 0.25);
  assertEquals(ghosts.stackOf("a"), 4, "the stacking it had is kept");
  ghosts.step(200, MOTION, NOTHING);
  const end = ghosts.step(300, MOTION, NOTHING);
  assertEquals([...end.gone], ["a"]);
  assertEquals(ghosts.endedAs("a"), "removed", "it now ends as a removal, to be let go");
});

Deno.test("departed: a removal that cannot fade lets go of a fade it was in", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  ghosts.start("a", 0, 0, MOTION);
  const reduced = { swapMs: 0, standard: MOTION.standard };
  assertFalse(departed.depart(block("a"), undefined, ghosts, reduced, 50));
  assertEquals([ghosts.has("a"), departed.size], [false, 0]);
});

Deno.test("departed: returning with motion reduced mid-fade drops the removed ghost", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  departed.depart(block("a"), 0, ghosts, MOTION, 0);
  const reduced = { swapMs: 0, standard: MOTION.standard };
  assert(departed.returns("a", ghosts, reduced, 100));
  assertEquals([ghosts.has("a"), ghosts.alphaOf("a", 100, reduced), departed.size], [false, 1, 0]);
  // A clock that is no number does the same.
  departed.depart(block("b"), 0, ghosts, MOTION, 0);
  assert(departed.returns("b", ghosts, MOTION, Number.NaN));
  assertFalse(ghosts.has("b"));
});

Deno.test("departed: returning fades back in from the share it is at, and only departed ids return", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  departed.depart(block("a"), 0, ghosts, MOTION, 0);
  assert(departed.returns("a", ghosts, MOTION, 100));
  assertAlmostEquals(ghosts.alphaOf("a", 100, MOTION), 0.5);
  assertAlmostEquals(ghosts.alphaOf("a", 150, MOTION), 0.625);
  assertFalse(departed.returns("never", ghosts, MOTION, 100), "a block never departed is no one's");
  assertFalse(ghosts.has("never"));
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertFalse(departed.returns(word, ghosts, MOTION, 0));
  });
});

Deno.test("departed: a removed fade runs on the exit curve, a return and a hide on the standard one", () => {
  const exit = (progress: number) => progress * progress;
  const motion = { swapMs: 200, standard: MOTION.standard, exit };
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  departed.depart(block("a"), 0, ghosts, motion, 0);
  // Halfway through, the exit curve has gone a quarter of the way, the standard one half.
  assertAlmostEquals(ghosts.alphaOf("a", 100, motion), 0.75);
  ghosts.start("h", 0, 0, motion);
  assertAlmostEquals(ghosts.alphaOf("h", 100, motion), 0.5, 1e-9, "a hide stays on standard");
  // A return fades in on the standard curve from the share it is at.
  assert(departed.returns("a", ghosts, motion, 100));
  assertAlmostEquals(ghosts.alphaOf("a", 100, motion), 0.75);
  assertAlmostEquals(ghosts.alphaOf("a", 200, motion), 0.875);
  // Without an exit curve the standard one is used.
  const plain = new ContentGhosts();
  departed.depart(block("b"), 0, plain, MOTION, 0);
  assertAlmostEquals(plain.alphaOf("b", 100, MOTION), 0.5);
});

Deno.test("departed: a ghost that left the board says it is leaving, so its card is hidden from assistive technology", () => {
  const departed = new DepartedBlocks();
  const ghosts = new ContentGhosts();
  departed.depart(block("a"), 0, ghosts, MOTION, 0);
  assertEquals(ghosts.lookOf("a", 50, MOTION, undefined)?.leaving, true);
  ghosts.start("h", 0, 0, MOTION);
  assertEquals(ghosts.lookOf("h", 50, MOTION, undefined)?.leaving, undefined);
  departed.returns("a", ghosts, MOTION, 50);
  assertEquals(
    ghosts.lookOf("a", 60, MOTION, undefined)?.leaving,
    undefined,
    "back, no longer leaving",
  );
  assertEquals(ghosts.lookOf("never", 0, MOTION, undefined), undefined);
});
