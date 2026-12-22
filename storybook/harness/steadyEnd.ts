/// <reference lib="dom" />
/**
 * @module
 * Ends a play that held the pointer at the board's edge where it began (#1386): the board scrolls
 * there for as long as the pointer stays, so how far it went, and what a drag or a marquee took on
 * the way, depends on how fast the machine draws. Once the play has checked what it came to check,
 * this takes back the edits it made, clears the selection and puts the camera where the story
 * opened, so its last picture is the same on every run.
 */
import type { Camera } from "@notorious/canvas";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Closes any editor, takes back `edits` edits (Ctrl+Z each), clears the selection and puts the camera back at
 * `camera`, then lets the board draw.
 */
export async function endWhereItBegan(
  state: HarnessState,
  camera: Camera,
  edits = 0,
): Promise<void> {
  // Escape first, so an editor a gesture opened closes and Ctrl+Z reaches the board.
  await pressKey("Escape");
  for (let edit = 0; edit < edits; edit++) await pressKey("z", { ctrlKey: true });
  await pressKey("Escape");
  state.select([]);
  state.setCamera(camera);
  await state.settled();
  await animationFrames(3);
}
