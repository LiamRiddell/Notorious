/// <reference lib="dom" />
/**
 * @module
 * The board's keys on each kind, in a browser (#1815, ADR-0417 K1 to K4): with one block of the kind
 * selected, an arrow nudges it and Shift and an arrow nudges it further, each as one change that
 * one Ctrl Z takes back whole, and Delete removes it and one Ctrl Z brings it back. The same play
 * runs on every kind, so a key learned on a sticky works the same on a frame; which command each key
 * is stays held by `keyMapEveryKind.test.ts`.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * How many changes the fake board has run so far.
 */
function runs(state: HarnessState): number {
  return state.log().filter((entry) => entry.kind === "run").length;
}

/**
 * Where the block `id` is, in board units.
 */
function xOf(state: HarnessState, id: string): number {
  return expectDefined(state.block(id), `the block ${id}`).x;
}

/**
 * Block `id` selected alone: an arrow nudges it and one Ctrl Z takes the nudge back, Shift and an
 * arrow nudges it further, and Delete removes it and one Ctrl Z brings it back.
 */
export async function keysDoTheSameOnTheKind(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  const home = xOf(state, id);
  // An arrow: a nudge to the right, one change, one Ctrl Z.
  const before = runs(state);
  await pressKey("ArrowRight");
  await waitUntil(() => xOf(state, id) > home, `${id} nudged by an arrow`);
  const small = xOf(state, id) - home;
  expectEqual(runs(state), before + 1, `${id}: one change for an arrow`);
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => xOf(state, id) === home, `${id} back with one Ctrl Z`);
  // Shift and an arrow: further than an arrow, again as one change.
  await pressKey("ArrowRight", { shiftKey: true });
  await waitUntil(
    () => xOf(state, id) > home + small,
    `${id} nudged further by Shift and an arrow`,
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => xOf(state, id) === home, `${id} back with one Ctrl Z again`);
  // Delete removes the block, and one Ctrl Z brings it back where it was.
  await pressKey("Delete");
  await waitUntil(() => state.block(id) === undefined, `${id} deleted`);
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(id) !== undefined, `${id} back after Delete`);
  expectTrue(xOf(state, id) === home, `${id} is where it was`);
}
