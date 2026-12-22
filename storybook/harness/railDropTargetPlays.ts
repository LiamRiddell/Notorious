/// <reference lib="dom" />
/**
 * @module
 * Where a block dragged from the rail will land (#1739, design specification 4.22): the frame under
 * the ghost is tinted as the frame a dragged card or a dropped file would go in is, the tint goes
 * when the ghost leaves the frame, and it goes with the drag, whether the block is let go or Escape
 * stops it. The view pans toward an edge the ghost is carried near, and rests in the middle.
 */
import { boardToScreen } from "@notorious/canvas";
import { STICKY } from "@notorious/plugin-stickies/model";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clientPoint, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { movePointerTo, POINTER_FIELDS } from "./railGhostPlays.ts";
import { railButton, railReady } from "./railPlays.ts";

/**
 * The empty frame of the frames board, which the ghost is carried over.
 */
const FRAME = "frame-empty";

/**
 * The page point at the middle of the empty frame.
 */
function frameMiddle(state: HarnessState): { clientX: number; clientY: number } {
  const frame = expectDefined(state.block(FRAME), FRAME);
  const screen = boardToScreen(state.camera(), {
    x: frame.x + frame.w / 2,
    y: frame.y + frame.h / 2,
  });
  return clientPoint(state.canvas, screen);
}

/**
 * The frame the scene tints as the drop target, or null while none is.
 */
function tinted(state: HarnessState): boolean {
  return (state.overlay()?.dropTarget ?? null) !== null;
}

/**
 * A sticky carried over the empty frame tints it, and a block carried back out of it, to the rail,
 * or stopped with Escape, leaves no tint.
 */
export async function frameTintsUnderTheGhost(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const source = railButton(STICKY.kind);
  const box = source.getBoundingClientRect();
  const start = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  source.dispatchEvent(
    new PointerEvent("pointerdown", { ...POINTER_FIELDS, ...start, button: 0, buttons: 1 }),
  );
  expectTrue(!tinted(state), "no tint before the drag");
  // Over the frame it is tinted, and drawn only once the overlay has had a frame.
  await movePointerTo(frameMiddle(state));
  await waitUntil(() => tinted(state), "the frame tinted under the ghost");
  // Over the rail it is not over the board, so the tint goes.
  await movePointerTo({ clientX: box.left + box.width / 2, clientY: box.top + box.height * 3 });
  await waitUntil(() => !tinted(state), "the tint gone over the rail");
  // Back over the frame, then Escape: the drag ends and so does the tint.
  await movePointerTo(frameMiddle(state));
  await waitUntil(() => tinted(state), "the frame tinted again");
  const before = state.blocks().length;
  await pressKey("Escape");
  await waitUntil(() => !tinted(state), "the tint gone after Escape");
  expectEqual(state.blocks().length, before, "nothing written");
  globalThis.dispatchEvent(
    new PointerEvent("pointerup", { ...POINTER_FIELDS, ...frameMiddle(state), buttons: 0 }),
  );
  await animationFrames(2);
  expectTrue(!tinted(state), "no tint once the pointer is up");
}

/**
 * The page point `inset` pixels inside the board's end edge, halfway down.
 */
function nearEnd(state: HarnessState, inset: number): { clientX: number; clientY: number } {
  const box = state.canvas.getBoundingClientRect();
  return { clientX: box.right - inset, clientY: box.top + box.height / 2 };
}

/**
 * A sticky carried within 48 pixels of the board's end edge pans the view toward it, and carried
 * back to the middle the view rests; Escape ends it with nothing written.
 */
export async function viewFollowsTheGhostToTheEdge(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const source = railButton(STICKY.kind);
  const box = source.getBoundingClientRect();
  const start = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  source.dispatchEvent(
    new PointerEvent("pointerdown", { ...POINTER_FIELDS, ...start, button: 0, buttons: 1 }),
  );
  await movePointerTo(frameMiddle(state));
  const began = state.camera();
  const resting = began.x;
  await animationFrames(6);
  expectEqual(state.camera().x, resting, "the view rests in the middle of the board");
  // Within the band the view moves toward the edge, frame after frame.
  await movePointerTo(nearEnd(state, 8));
  await waitUntil(() => state.camera().x > resting + 20, "the view panned toward the end edge");
  // Back in the middle it rests again.
  await movePointerTo(frameMiddle(state));
  await animationFrames(2);
  const stopped = state.camera().x;
  await animationFrames(6);
  expectEqual(state.camera().x, stopped, "the view rests once the ghost is back in the middle");
  const before = state.blocks().length;
  await pressKey("Escape");
  expectEqual(state.blocks().length, before, "nothing written");
  // The view goes back where it began, so the story's picture is the same on every run.
  state.setCamera(began);
  await animationFrames(2);
}
