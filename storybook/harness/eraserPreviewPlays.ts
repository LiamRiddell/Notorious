/// <reference lib="dom" />
/**
 * @module
 * The eraser's preview (#1827): a drawing under the eraser fades to the dim (`dim-unmatched`, 0.3)
 * over `duration-fast` while the pointer is down, and goes on release as before. A drawing is drawn
 * by its kit card from 35% up, which is DOM, and by the board's own drawing below it, which is
 * pixels, so the play reads the card's opacity at 100% and the pixel on the line at 25%. (The
 * board's pixel reader sees nothing of a drawing at 100%: the card draws it there, not the board.)
 */
import { boardToScreen } from "@notorious/canvas";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { railReady } from "./railPlays.ts";

/**
 * How many frames the fade is given: `duration-fast` is 150 ms, a dozen frames at 60 Hz.
 */
const FADE_FRAMES = 30;

/**
 * How many moves the swipe is split into.
 */
const SWIPE_STEPS = 40;

/**
 * The strongest opacity drawn within a few pixels of `point`, since a line is thin.
 */
function inkAt(state: HarnessState, point: { readonly x: number; readonly y: number }): number {
  let strongest = 0;
  for (let dx = -4; dx <= 4; dx += 2) {
    for (let dy = -4; dy <= 4; dy += 2) {
      strongest = Math.max(strongest, state.drawnColorAt({ x: point.x + dx, y: point.y + dy })[3]);
    }
  }
  return strongest;
}

/**
 * Picks the eraser and swipes onto the blue line, reading `read` once the fade has run with the
 * pointer still down on it; answers what `read` saw and checks the line goes on release.
 */
async function swipeOntoTheLine<Seen>(
  state: HarnessState,
  read: () => Seen,
): Promise<Seen> {
  await railReady();
  await pressKey("e");
  await waitUntil(() => useBoardStore.getState().tool === "erase", "the eraser");
  // The swipe ends on the blue line, which runs from (300, 260) to (440, 400) in board units.
  const onTheLine = boardToScreen(state.camera(), { x: 370, y: 330 });
  const from = boardToScreen(state.camera(), { x: 150, y: -20 });
  let seen: Seen | undefined;
  await dragOnCanvas(state.canvas, from, onTheLine, {
    steps: SWIPE_STEPS,
    onStep: async (step) => {
      if (step !== SWIPE_STEPS - 1) return;
      await animationFrames(FADE_FRAMES);
      seen = read();
    },
  });
  await waitUntil(() => state.block("stroke-line") === undefined, "the line erased on release");
  expectEqual(useBoardStore.getState().tool, "erase", "the eraser stays");
  await pressKey("Escape");
  if (seen === undefined) throw new StoryCheckError("the swipe never reached its last step");
  return seen;
}

/**
 * At 100% the line's card is whole before the swipe and at the dim while the eraser is over it.
 */
export async function eraserDimsTheCard(): Promise<void> {
  const state = await settledHarness();
  const card = () => document.querySelector<HTMLElement>('[data-block="stroke-line"]');
  const opacity = () => Number.parseFloat(getComputedStyle(card() ?? document.body).opacity);
  await waitUntil(() => card() !== null, "the line's card");
  expectEqual(opacity(), 1, "the line is whole before the swipe");
  const dimmed = await swipeOntoTheLine(state, opacity);
  expectTrue(dimmed > 0.25 && dimmed < 0.35, `the card fades to the dim, read ${dimmed}`);
}

/**
 * At 25% the board draws the line itself, and its pixels fade to about the dim share of what they
 * were while the eraser is over it.
 */
export async function eraserDimsTheBoardDrawing(): Promise<void> {
  const state = await settledHarness();
  const onTheLine = boardToScreen(state.camera(), { x: 370, y: 330 });
  const whole = inkAt(state, onTheLine);
  expectTrue(whole > 0, "the board draws the line below the kit's zoom");
  const dimmed = await swipeOntoTheLine(state, () => inkAt(state, onTheLine));
  expectTrue(dimmed > 0 && dimmed < whole * 0.5, `the line fades: ${whole}, then ${dimmed}`);
}
