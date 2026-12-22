/// <reference lib="dom" />
/**
 * @module
 * Removing overlaps from the context toolbar (#554), on the sticky colors board: sticky b is
 * moved half onto sticky a, the three plain stickies are selected, and Remove overlaps on the
 * Align menu moves a and b apart in one change, so no two overlap, while c, which overlapped
 * nothing, stays where it was.
 */
import { expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickAlignRow } from "./flowLayoutPlays.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince, toolbarAtRest, toolbarShown } from "./toolbarPlays.ts";

/**
 * The three plain stickies.
 */
const IDS = ["sticky-a", "sticky-b", "sticky-c"];

/**
 * Whether the boxes of blocks `one` and `other` share some area.
 */
function overlap(state: HarnessState, one: string, other: string): boolean {
  const first = state.block(one);
  const second = state.block(other);
  if (first === undefined || second === undefined) return false;
  return second.x < first.x + first.w && first.x < second.x + second.w &&
    second.y < first.y + first.h && first.y < second.y + second.h;
}

/**
 * Sticky b moved half onto a, then Remove overlaps from the Align menu: one change, nothing
 * overlapping after it, and c where it was.
 */
export async function removeOverlaps(): Promise<void> {
  const state = await settledHarness();
  // Sticky b half onto a, then c's place noted, since it overlaps nothing and must stay.
  const under = state.block("sticky-a");
  expectTrue(under !== undefined, "sticky a");
  state.run("board.block.move", {
    id: "sticky-b",
    x: under.x + under.w / 2,
    y: under.y + under.h / 2,
  });
  await waitUntil(() => overlap(state, "sticky-a", "sticky-b"), "b over a");
  const apart = state.block("sticky-c");
  const cBefore = apart === undefined ? [] : [apart.x, apart.y];
  state.select(IDS);
  await waitUntil(toolbarShown, "the toolbar over the selection");
  await toolbarAtRest();
  const from = state.log().length;
  await clickAlignRow("Remove overlaps");
  await waitUntil(
    () => !overlap(state, "sticky-a", "sticky-b"),
    "a and b apart",
  );
  const cAfter = state.block("sticky-c");
  expectSameList(
    cAfter === undefined ? [] : [cAfter.x, cAfter.y],
    cBefore,
    "c stays",
  );
  expectTrue(
    !overlap(state, "sticky-a", "sticky-c") &&
      !overlap(state, "sticky-b", "sticky-c"),
    "nothing overlaps c",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.separate"],
    "one change",
  );
  await toolbarAtRest();
}
