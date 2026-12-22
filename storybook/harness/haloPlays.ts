/// <reference lib="dom" />
/**
 * @module
 * The checks of the chat highlight stories (agent chat step 3, section 5.27): one block gets one
 * halo, 200 get a halo each, 10,000 get one outline of their bounds with no React draw, ids the
 * board does not have draw nothing, and reduced motion shows the halo at once. Each reads the
 * overlay frame the scene last drew (`overlay().halo`).
 */
import { expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { settledHarness } from "./boardPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Highlights the first `count` blocks and waits for the overlay to draw the halo; answers the
 * halo as drawn.
 */
async function highlighted(state: HarnessState, count: number) {
  const ids = state.blocks().slice(0, count).map((block) => block.id);
  expectEqual(state.scene().chat.highlight(ids, "assistant"), true, "the highlight being accepted");
  await waitUntil(() => (state.overlay()?.halo ?? null) !== null, "the halo drawn");
  return { ids, halo: state.overlay()?.halo };
}

/**
 * One block: one halo, and it is the block's own box.
 */
export async function oneBlockOneHalo(): Promise<void> {
  const state = await settledHarness();
  const { halo } = await highlighted(state, 1);
  expectEqual(halo?.outline, false, "no outline for one block");
  expectEqual(halo?.rects.length, 1, "one halo");
}

/**
 * 200 blocks: a halo each, at most.
 */
export async function twoHundredBlocksHaloEach(): Promise<void> {
  const state = await settledHarness();
  const { halo } = await highlighted(state, 200);
  expectEqual(halo?.outline, false, "a halo each at 200");
  expectEqual(halo?.rects.length, 200, "200 halos");
}

/**
 * Every block of a big board: one outline, and React drew nothing for it.
 */
export async function manyBlocksOneOutline(): Promise<void> {
  const state = await settledHarness();
  const renders = state.toolbarRenders();
  const { halo, ids } = await highlighted(state, 10_000);
  expectTrue(ids.length > 200, "more than 200 blocks on the board");
  expectEqual(halo?.outline, true, "one outline");
  expectEqual(halo?.rects.length, 1, "one box");
  expectEqual(state.toolbarRenders(), renders, "no React draw for the highlight");
}

/**
 * Ids the board does not have, prototype names and look-alikes draw nothing and break nothing.
 */
export async function missingIdsDrawNothing(): Promise<void> {
  const state = await settledHarness();
  const ids = ["__proto__", "constructor", "gone", "Вlock", "<script>alert(1)</script>"];
  expectEqual(state.scene().chat.highlight(ids, "assistant"), true, "the list being accepted");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expectEqual(state.overlay()?.halo ?? null, null, "no halo for ids that are not blocks");
  expectEqual(state.scene().chat.highlight(ids, "toString"), false, "an unknown tone refused");
  expectEqual(
    state.scene().chat.highlight("b0", "assistant"),
    false,
    "ids that are no list refused",
  );
}

/**
 * Under reduced motion the halo is whole in the first frame.
 */
export async function haloAtOnceUnderReducedMotion(): Promise<void> {
  const state = await settledHarness();
  await withReducedMotion(async () => {
    const { halo } = await highlighted(state, 1);
    expectEqual(halo?.alpha, 1, "the halo whole at once");
  });
}
