/**
 * @module
 * The page's height animation for a card that collapses or expands (#771): the keyframes cut the
 * card at its edge, a fold plays over `FOLD_MS` with the scene's easing, a small change, a height
 * that is not usable, reduced motion and a used-up frame snap instead, and the budget of folds a
 * frame starts again with the next frame and costs nothing until a card folds.
 */
import { assert, assertEquals } from "@std/assert";
import { FOLD_MS } from "@notorious/canvas";
import {
  FOLD_EASING,
  FoldBudget,
  type FoldElement,
  foldKeyframes,
  type FoldPlayer,
  MOST_FOLDED_PER_FRAME,
  playFold,
} from "../src/foldMotion.ts";

/**
 * An element that records the animations it is asked for.
 */
function recording(): {
  element: FoldElement;
  played: { keyframes: Keyframe[]; options: unknown }[];
} {
  const played: { keyframes: Keyframe[]; options: unknown }[] = [];
  const player: FoldPlayer = { cancel: () => {} };
  return {
    element: {
      animate: (keyframes, options) => {
        played.push({ keyframes, options });
        return player;
      },
    },
    played,
  };
}

/**
 * A budget whose frames are ended by hand.
 */
function handBudget(limit = 2): { budget: FoldBudget; endFrame: () => void; asked: () => number } {
  const tasks: (() => void)[] = [];
  let asked = 0;
  const budget = new FoldBudget(limit, (task) => {
    asked++;
    tasks.push(task);
  });
  return {
    budget,
    endFrame: () => void tasks.splice(0).forEach((task) => task()),
    asked: () => asked,
  };
}

Deno.test("fold motion: the keyframes go from one height to the other with the overflow cut", () => {
  assertEquals(foldKeyframes(240, 56), [
    { height: "240px", overflow: "hidden" },
    { height: "56px", overflow: "hidden" },
  ]);
});

Deno.test("fold motion: a fold plays over FOLD_MS, easing out, and answers its animation", () => {
  const { element, played } = recording();
  const { budget } = handBudget();
  const player = playFold(element, 240, 56, { still: false, budget });
  assert(player !== null);
  assertEquals(played.length, 1);
  assertEquals(played[0]?.options, { duration: FOLD_MS, easing: FOLD_EASING });
  assertEquals(FOLD_MS, 200, "duration-base");
});

Deno.test("fold motion: reduced motion, a small change and heights that are no heights snap", () => {
  const { element, played } = recording();
  const { budget } = handBudget(100);
  assertEquals(playFold(element, 240, 56, { still: true, budget }), null);
  assertEquals(playFold(element, 100, 101, { still: false, budget }), null);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5]) {
    assertEquals(playFold(element, bad, 56, { still: false, budget }), null, `from ${bad}`);
    assertEquals(playFold(element, 240, bad, { still: false, budget }), null, `to ${bad}`);
  }
  assertEquals(played, []);
  // An element with no animations (an old webview) snaps rather than throws.
  assertEquals(playFold({}, 240, 56, { still: false, budget }), null);
});

Deno.test("fold motion: only a few folds start in a frame, the share starting again with the next", () => {
  const { element, played } = recording();
  const { budget, endFrame, asked } = handBudget(2);
  const options = { still: false, budget };
  assert(playFold(element, 240, 56, options) !== null);
  assert(playFold(element, 240, 56, options) !== null);
  assertEquals(playFold(element, 240, 56, options), null, "the third snaps");
  assertEquals(played.length, 2);
  assertEquals(asked(), 1, "one frame asked for, whatever the count");
  endFrame();
  assert(playFold(element, 240, 56, options) !== null, "the next frame has its share");
});

Deno.test("fold motion: a budget asks for nothing until a fold is taken, and a refused change costs no frame", () => {
  const { budget, asked } = handBudget(0);
  assertEquals(asked(), 0);
  assertEquals(budget.take(), false);
  assertEquals(asked(), 0, "a share of none asks for no frame");
  assert(MOST_FOLDED_PER_FRAME > 0 && MOST_FOLDED_PER_FRAME <= 100);
});

Deno.test("fold motion: hostile: 10,000 cards folding in one frame start the share and snap the rest", () => {
  const { element, played } = recording();
  const { budget } = handBudget(MOST_FOLDED_PER_FRAME);
  let started = 0;
  for (let index = 0; index < 10_000; index++) {
    if (playFold(element, 240, 56, { still: false, budget }) !== null) started++;
  }
  assertEquals([started, played.length], [MOST_FOLDED_PER_FRAME, MOST_FOLDED_PER_FRAME]);
});

Deno.test("fold motion: a card closed mid-fold is canceled and the page asks for no frame at rest", () => {
  const canceled: string[] = [];
  const player: FoldPlayer = { cancel: () => void canceled.push("canceled") };
  const element: FoldElement = { animate: () => player };
  const { budget, endFrame, asked } = handBudget(2);
  const playing = playFold(element, 240, 56, { still: false, budget });
  assert(playing !== null);
  assertEquals(asked(), 1, "one frame is asked for when the fold starts");
  // The board closes part way through: the page cancels the animation it held.
  playing.cancel();
  assertEquals(canceled, ["canceled"]);
  // The frame the budget asked for ends, and nothing asks for another: the page is at rest.
  endFrame();
  endFrame();
  assertEquals(asked(), 1);
  // A fold after the close starts a new share, as a fresh board would.
  assert(playFold(element, 240, 56, { still: false, budget }) !== null);
  assertEquals(asked(), 2);
});
