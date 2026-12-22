/// <reference lib="dom" />
/**
 * @module
 * The checks of the Code Mode preview difference stories (#3560): blocks a preview would add,
 * change and remove are outlined on the board, each kind its own line, ids the board does not have
 * draw nothing, and the outlines go the moment the difference is cleared (the run left the feed).
 * Each reads the overlay frame the scene last drew (`overlay().difference`).
 */
import { expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { settledHarness } from "./boardPlays.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Shows a difference over the first six blocks, two of each kind, and waits for the overlay to
 * draw it; answers the ids used.
 */
async function showing(state: HarnessState): Promise<readonly string[]> {
  const ids = state.blocks().slice(0, 6).map((block) => block.id);
  expectEqual(
    state.scene().chat.showDifference({
      added: ids.slice(0, 2),
      changed: ids.slice(2, 4),
      removed: ids.slice(4, 6),
    }),
    true,
    "the difference being accepted",
  );
  await waitUntil(() => state.overlay()?.difference !== undefined, "the difference drawn");
  return ids;
}

/**
 * Two blocks of each kind: each kind has its own outlines.
 */
export async function threeKindsOutlined(): Promise<void> {
  const state = await settledHarness();
  await showing(state);
  const difference = state.overlay()?.difference;
  expectEqual(difference?.added.length, 2, "two added");
  expectEqual(difference?.changed.length, 2, "two changed");
  expectEqual(difference?.removed.length, 2, "two removed");
}

/**
 * Ids the board does not have, prototype names and look-alikes draw nothing and break nothing.
 */
export async function missingIdsDrawNothing(): Promise<void> {
  const state = await settledHarness();
  const gone = ["__proto__", "constructor", "gone", "Вlock", "<script>alert(1)</script>"];
  expectEqual(
    state.scene().chat.showDifference({ added: gone, changed: gone.slice(0, 1), removed: [] }),
    true,
    "the difference being accepted",
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  expectEqual(state.overlay()?.difference, undefined, "nothing drawn for ids that are not blocks");
  // Something that is no difference clears what was held, so it is a change.
  expectEqual(state.scene().chat.showDifference("added"), true, "a non difference clearing");
  expectEqual(state.scene().chat.showDifference("added"), false, "a repeat changing nothing");
}

/**
 * The run leaves the feed: clearing the difference takes every outline away at once.
 */
export async function outlinesGoWithTheRun(): Promise<void> {
  const state = await settledHarness();
  await showing(state);
  expectTrue(state.scene().chat.showDifference(null), "the clear being a change");
  await waitUntil(() => state.overlay()?.difference === undefined, "the outlines gone");
}
