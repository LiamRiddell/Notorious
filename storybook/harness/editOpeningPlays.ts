/// <reference lib="dom" />
/**
 * @module
 * An edit still opening, from the audit's Editing text table (#21,
 * docs/features/canvas-interactions.md, "Leaving an edit still opening") on the real board, played
 * for the coverage check (#1377): a block just added opens for editing once it arrives; Escape or
 * a press away before then drops the edit, so it never opens over what the press did; and what is
 * typed while it waits is kept and typed into it once it arrives.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey, sendPointer } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Asks to edit `id`, which is not on the board yet, and waits for the edit to wait for it.
 */
async function editOnItsWay(state: HarnessState, id: string): Promise<void> {
  expectTrue(state.block(id) === undefined, `${id} not on the board yet`);
  expectTrue(state.editWhenItArrives(id), `the edit of ${id} asked for`);
  await waitUntil(() => state.edit().phase === "opening", `the edit waiting for ${id}`);
}

/**
 * Someone else adds sticky `id` beside the board's sticky, as a block on its way arrives.
 */
async function arrive(state: HarnessState, id: string, x: number): Promise<void> {
  const added = state.remote([{
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 300, w: 200, h: 200 } },
  }]);
  expectTrue(added, `${id} added`);
  await waitUntil(() => state.block(id) !== undefined, `${id} on the board`);
  await animationFrames(3);
}

/**
 * Escape before the block arrives drops its edit, and so does a press away; once each block
 * arrives no edit opens over it. Keys typed while the third waits are typed into it once it does.
 */
export async function leavingAnEditStillOpening(): Promise<void> {
  const state = await settledHarness();
  // Escape while the block is on its way.
  await editOnItsWay(state, "sticky-escaped");
  await pressKey("Escape");
  expectEqual(state.edit().phase, "idle", "Escape drops the edit on its way");
  await arrive(state, "sticky-escaped", 0);
  expectEqual(state.edit().phase, "idle", "no edit opens once the block arrives");
  // A press on the empty board while the block is on its way.
  await editOnItsWay(state, "sticky-pressed");
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  sendPointer(state.canvas, "pointerdown", empty);
  sendPointer(state.canvas, "pointerup", empty);
  await animationFrames(2);
  expectEqual(state.edit().phase, "idle", "a press away drops the edit on its way");
  await arrive(state, "sticky-pressed", 240);
  expectEqual(state.edit().phase, "idle", "no edit opens over what the press did");
  // Keys typed while the block is on its way, then the block arriving.
  await editOnItsWay(state, "sticky-typed");
  await pressKey("H");
  await pressKey("i");
  await arrive(state, "sticky-typed", 480);
  await waitUntil(
    () => state.edit().phase === "editing" && state.edit().block === "sticky-typed",
    "the edit open once the block arrives",
  );
  await pressKey("Escape");
  await state.settled();
  await waitUntil(
    () => state.block("sticky-typed")?.text.includes("Hi") === true,
    "the keys typed while it waited, kept in it",
  );
}
