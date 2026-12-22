/// <reference lib="dom" />
/**
 * @module
 * Play steps for frames taking in cards (#110): a frame drawn around two stickies takes both in,
 * and a sticky dragged over that frame shows it as the target, outlined and tinted, then joins it
 * on release.
 */
import { FRAME } from "@notorious/model/blocks";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, pointerStep } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { railButton, railReady } from "./railPlays.ts";

/**
 * The frame the board holds now that it did not hold in `before`.
 */
function newFrame(state: HarnessState, before: ReadonlySet<string>) {
  return state.blocks().find((block) => block.kind === FRAME.kind && !before.has(block.id));
}

/**
 * Draws a frame with the frame tool around sticky-a and sticky-b, 20 pixels out, and answers it.
 */
async function drawAroundTwo(state: HarnessState) {
  await railReady();
  railButton("frame").click();
  await waitUntil(
    () => useBoardStore.getState().tool === FRAME.kind,
    "the frame tool",
  );
  const first = expectDefined(
    state.blockBounds("sticky-a"),
    "sticky-a on screen",
  );
  const second = expectDefined(
    state.blockBounds("sticky-b"),
    "sticky-b on screen",
  );
  const before = new Set(state.blocks().map((block) => block.id));
  // Ctrl is not held, so the frame takes in what it covers; the grid may move its edges a little.
  await dragOnCanvas(
    state.canvas,
    { x: first.x - 20, y: first.y - 20 },
    { x: second.x + second.w + 20, y: second.y + second.h + 20 },
  );
  await waitUntil(
    () => newFrame(state, before) !== undefined,
    "the drawn frame",
  );
  const frame = expectDefined(newFrame(state, before), "the drawn frame");
  // Its name opens for typing; Escape keeps "Frame N" and leaves the board at rest.
  await pressOn(await editorOf(frame.id, "title"), "Escape");
  await waitUntil(
    () => state.edit().phase === "idle",
    "the frame's name closed",
  );
  return frame;
}

/**
 * A frame drawn around two stickies takes both in, and leaves the third out.
 */
export async function drawnFrameTakesTwo(): Promise<void> {
  const state = await settledHarness();
  const frame = await drawAroundTwo(state);
  expectSameList(
    ["sticky-a", "sticky-b", "sticky-c"].map((id) => state.block(id)?.parent ?? "board"),
    [frame.id, frame.id, "board"],
    "the stickies' frames after the draw",
  );
}

/**
 * A sticky dragged over the drawn frame shows it as the target (outlined and tinted, its name
 * blue), and joins it on release.
 */
export async function draggedStickyJoins(): Promise<void> {
  const state = await settledHarness();
  const frame = await drawAroundTwo(state);
  const from = expectDefined(
    state.blockOnScreen("sticky-c"),
    "sticky-c on screen",
  );
  const inside = expectDefined(
    state.blockBounds(frame.id),
    "the frame on screen",
  );
  // Drag the sticky from its own middle to the middle of the frame, pausing to look mid-drag.
  const to = { x: inside.x + inside.w / 2, y: inside.y + inside.h / 2 };
  pointerStep(state.canvas, "pointerdown", from);
  pointerStep(state.canvas, "pointermove", { x: from.x + 10, y: from.y + 10 });
  pointerStep(state.canvas, "pointermove", to);
  await animationFrames(2);
  const drawn = expectDefined(
    state.overlay() ?? undefined,
    "the overlay mid-drag",
  );
  expectTrue(
    drawn.dropTarget !== null,
    "the frame outlined as the drop target",
  );
  pointerStep(state.canvas, "pointerup", to);
  await waitUntil(
    () => state.block("sticky-c")?.parent === frame.id,
    "sticky-c in the frame",
  );
  expectEqual(state.block("sticky-c")?.parent, frame.id, "sticky-c's frame");
}
