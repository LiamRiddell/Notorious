/// <reference lib="dom" />
/**
 * @module
 * The context toolbar glides when the selection moves while it shows (design 4.4.1, motion, #1707):
 * a click on another block moves the bar to its new place over `duration-base` as a transform
 * animation, and with less motion asked for it jumps, no animation ever starting.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, clickOnCanvas } from "./gestures.ts";
import { selectAndSeeToolbar, toolbarElement } from "./toolbarPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * Whether the bar has a transform animation running: the glide.
 */
function gliding(bar: HTMLElement): boolean {
  return bar.getAnimations().some((motion) =>
    motion.effect instanceof KeyframeEffect &&
    motion.effect.getKeyframes().some((frame) => frame["transform"] !== undefined)
  );
}

/**
 * Selects the sticky, then clicks the note while the bar shows, and reports whether the bar was
 * seen gliding in the frames that followed, and whether it ended in a new place.
 */
async function moveTheSelection(): Promise<{ readonly glided: boolean; readonly moved: boolean }> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-sticky");
  const bar = toolbarElement();
  const first = bar.getBoundingClientRect();
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen("kind-note"), "the note"));
  let glided = false;
  for (let frame = 0; frame < 8; frame++) {
    glided = glided || gliding(bar);
    await animationFrames(1);
  }
  await waitUntil(() => !gliding(bar), "the glide over");
  const last = bar.getBoundingClientRect();
  return { glided, moved: Math.abs(last.left - first.left) + Math.abs(last.top - first.top) > 4 };
}

/**
 * Another block selected while the bar shows: the bar glides to its new place.
 */
export async function toolbarGlidesToTheNextBlock(): Promise<void> {
  const result = await moveTheSelection();
  expectTrue(result.moved, "the bar ended in a new place");
  expectTrue(result.glided, "the bar was seen gliding there");
}

/**
 * With less motion asked for, the bar jumps: it ends in the new place and no glide ever ran.
 */
export async function toolbarJumpsUnderReducedMotion(): Promise<void> {
  await withReducedMotion(async () => {
    const result = await moveTheSelection();
    expectTrue(result.moved, "the bar ended in a new place");
    expectTrue(!result.glided, "no glide under reduced motion");
  });
}
