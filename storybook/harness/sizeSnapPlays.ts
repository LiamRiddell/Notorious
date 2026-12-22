/**
 * @module
 * Same size on a resize (#1818) on the real board: the right side of the frame on the per kind
 * board dragged to within a few units of the note's width takes that width, and a size guide
 * measures the frame and the note while the drag holds it, fading in over `duration-fast`.
 */
import { type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pathBetween, pointerStep } from "./gestures.ts";
import {
  expectBlocksInView,
  handleOnScreen,
  keepClearOfTheEdge,
  KIND_ROW,
} from "./handleOnScreen.ts";
import { pressPointOf } from "./pressPoints.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The note's width on the per kind board, which the frame's width is brought close to.
 */
const NOTE_WIDTH = 320;

/**
 * How many units short of the note's width the pointer puts the frame's right side: inside the
 * 6 pixel reach at 100%.
 */
const SHORT = 3;

/**
 * Selects the frame and answers where its bottom right handle is and where the pointer goes to ask for a
 * width SHORT units under the note's.
 */
async function handleAndTarget(state: HarnessState): Promise<{ from: Point; to: Point }> {
  // A click on the frame's name selects it, as a person's does, so its handles are drawn.
  await clickOnCanvas(state.canvas, pressPointOf(state, "kind-frame"));
  await waitForList(() => state.selection(), ["kind-frame"], "the frame selected");
  await waitUntil(
    () => (state.overlay()?.handles ?? []).some((entry) => entry.handle === "se"),
    "the frame's bottom right handle drawn",
  );
  // With the handle drawn it is moved clear of the canvas's right edge, whose scroll would move
  // the view under the drag.
  await keepClearOfTheEdge(state, "se");
  expectBlocksInView(state, KIND_ROW);
  // The press on the handle comes well after the click that selected, so it is not read as the
  // second click of a double click.
  await new Promise((resolve) => setTimeout(resolve, 500));
  const block = expectDefined(state.block("kind-frame"), "the frame");
  const from = handleOnScreen(state, "se");
  const zoom = state.camera().zoom;
  return { from, to: { x: from.x - (block.w - (NOTE_WIDTH - SHORT)) * zoom, y: from.y } };
}

/**
 * Presses the frame's bottom right handle and moves to the point that asks for a width just short of the
 * note's, a frame at a time, the button still down.
 */
async function pressAndMove(state: HarnessState, from: Point, to: Point): Promise<void> {
  pointerStep(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, to, 12)) {
    pointerStep(state.canvas, "pointermove", point);
    await animationFrames(1);
  }
}

/**
 * The right side dragged to 317 takes the note's 320 with a size guide over the frame and the note
 * that fades in; let go, the frame is 320 wide and no guide is left.
 */
export async function sameSizeWhileResizing(): Promise<void> {
  const state = await settledHarness();
  const { from, to } = await handleAndTarget(state);
  await pressAndMove(state, from, to);
  // The guide's opacity the first frame it is drawn shows it fades in rather than pops.
  await waitUntil(
    () => (state.overlay()?.sizes?.length ?? 0) === 1,
    "the size guide drawn",
  );
  const first = state.overlay();
  expectEqual(first?.sizes?.[0]?.boxes.length, 2, "the frame and the note measured");
  expectTrue((first?.guideAlpha ?? 1) < 1, `the guide faded in (${first?.guideAlpha})`);
  pointerStep(state.canvas, "pointerup", to);
  await waitUntil(
    () => state.block("kind-frame")?.w === NOTE_WIDTH,
    "the frame as wide as the note",
  );
  await waitUntil(() => (state.overlay()?.sizes?.length ?? 0) === 0, "no size guide once let go");
}

/**
 * The same drag held where it snaps, once the guide has faded in: for the screenshot.
 */
export async function sameSizeHeld(): Promise<void> {
  const state = await settledHarness();
  const { from, to } = await handleAndTarget(state);
  await pressAndMove(state, from, to);
  await waitUntil(() => (state.overlay()?.sizes?.length ?? 0) === 1, "the size guide drawn");
  // Past `duration-fast` the fade is done; a move of one pixel draws a frame at the end of it, so the held screenshot shows the guide whole.
  await new Promise((resolve) => setTimeout(resolve, 400));
  pointerStep(state.canvas, "pointermove", { x: to.x + 1, y: to.y });
  await animationFrames(3);
  expectEqual(state.overlay()?.sizes?.length ?? 0, 1, "the size guide still drawn");
}
