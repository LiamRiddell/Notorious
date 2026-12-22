/// <reference lib="dom" />
/**
 * @module
 * Crop mode by keyboard alone (#1826): Enter on a selected image opens crop mode, Ctrl+Shift+Left
 * brings the crop's right side in by 10 board units, Shift+Right slides the crop 10 units, Enter
 * keeps it as one change, and Escape in a second crop leaves the image as the first left it.
 */
import { expectDefined, expectEqual, expectNear, expectSameList } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince } from "./toolbarPlays.ts";

/**
 * Whether crop mode is open.
 */
function cropOpen(): boolean {
  return document.querySelector("[data-crop-mode]") !== null;
}

/**
 * Selects `id` and opens crop mode with Enter, as a person who never reaches for the pointer does.
 */
async function openWithEnter(state: HarnessState, id: string): Promise<void> {
  state.select([id]);
  await waitForList(() => state.selection(), [id], "the image selected");
  await animationFrames(2);
  await pressKey("Enter");
  await waitUntil(cropOpen, "crop mode opened by Enter");
  await animationFrames(2);
}

/**
 * Crops by keys: the right side in 30 units (Ctrl+Shift+Left three times), the crop slid right 20
 * (Shift+Right twice), Enter keeps it as one change; a second crop of arrows and Escape changes
 * nothing.
 */
export async function keyboardCropKeepsAndCancels(): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(state.block("image-alt"), "the image");
  await openWithEnter(state, "image-alt");
  const from = state.log().length;
  for (let press = 0; press < 3; press++) {
    await pressKey("ArrowLeft", { ctrlKey: true, shiftKey: true });
  }
  for (let press = 0; press < 2; press++) await pressKey("ArrowRight", { shiftKey: true });
  await pressKey("Enter");
  await waitUntil(() => state.block("image-alt")?.image?.crop !== undefined, "the crop kept");
  expectEqual(cropOpen(), false, "crop mode ended");
  expectSameList(runsSince(state, from), ["board.image.crop"], "one change");
  const kept = expectDefined(state.block("image-alt"), "the cropped image");
  expectNear(kept.w, before.w - 30, 1, "30 units narrower");
  expectNear(kept.image?.crop?.x ?? 0, 20 / before.w, 0.005, "slid 20 units");
  expectNear(kept.image?.crop?.w ?? 0, 1 - 30 / before.w, 0.005, "the part kept");
  // A second crop, left with Escape, is no change.
  await openWithEnter(state, "image-alt");
  const second = state.log().length;
  await pressKey("ArrowLeft", { ctrlKey: true, shiftKey: true });
  await pressKey("Escape");
  await waitUntil(() => !cropOpen(), "crop mode left");
  expectSameList(runsSince(state, second), [], "no change");
  expectEqual(state.block("image-alt")?.w, kept.w, "its size as the first crop left it");
}
