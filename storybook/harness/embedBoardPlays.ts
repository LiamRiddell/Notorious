/// <reference lib="dom" />
/**
 * @module
 * Play steps for the real embed layer on a stand-in board (#182, ADR-0259, ADR-0270): the
 * browser test that panning the active embed off the screen removes its frame. A play starts the
 * card's player as Enter does and reads the page's own DOM: one sandboxed frame while the card is
 * on screen, even partly; none, and no player held in the store, once the card is wholly off the
 * screen, under 200 pixels wide on screen, or at a camera that is not a camera; and panning back
 * does not bring the player back.
 */
import { EMBED_SANDBOX } from "@notorious/protocol";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { playStoryCard } from "./embedBoardStory.tsx";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";

/**
 * The frames of the embed layer now on the page.
 */
function frames(): HTMLIFrameElement[] {
  return [
    ...document.querySelectorAll<HTMLIFrameElement>(
      "[data-embed-layer] iframe",
    ),
  ];
}

/**
 * Plays the story's card and waits for its one frame. The story's board settles when the page
 * theme is applied, and a settling board starts again with nothing playing, which would drop a
 * card played in that moment; the card is played again for as long as nothing plays and no frame
 * is there, so the wait ends with the frame or fails as it did.
 */
async function playAndWaitForFrame(why: string): Promise<void> {
  expectTrue(playStoryCard(), "the card plays");
  await waitUntil(() => {
    if (frames().length === 0 && useBoardStore.getState().playing === null) playStoryCard();
    return frames().length === 1;
  }, why);
}

/**
 * Plays the story's card and waits for its one frame.
 */
async function startPlayer(): Promise<HTMLIFrameElement> {
  expectEqual(frames().length, 0, "no frame before anyone plays");
  await playAndWaitForFrame("the player's frame");
  const frame = expectDefined(frames()[0], "the frame");
  expectEqual(frame.getAttribute("sandbox"), EMBED_SANDBOX, "sandboxed");
  expectEqual(
    useBoardStore.getState().playing,
    "card",
    "the card is the one playing",
  );
  return frame;
}

/**
 * Moves the camera to `x`, `y` at `zoom`.
 */
function look(x: number, y: number, zoom: number): void {
  useBoardStore.getState().setCamera({ x, y, zoom });
}

/**
 * Waits for the player to go: no frame on the page, nothing playing in the store.
 */
async function playerGoes(why: string): Promise<void> {
  await waitUntil(
    () => frames().length === 0 && useBoardStore.getState().playing === null,
    why,
  );
}

/**
 * Panning the card wholly off the screen removes the frame, and panning back does not bring it
 * back.
 */
export async function panOffRemovesFrame(): Promise<void> {
  await startPlayer();
  look(5_000, 0, 1);
  await playerGoes("the frame removed once its card is off the screen");
  look(0, 0, 1);
  await animationFrames(6);
  expectEqual(frames().length, 0, "panning back plays nothing");
  expectEqual(useBoardStore.getState().playing, null, "and holds no player");
}

/**
 * Panning in each direction past the edge removes the frame; a card still partly on the screen
 * keeps it.
 */
export async function partlyOnScreenKeepsFrame(): Promise<void> {
  const frame = await startPlayer();
  // 80 screen pixels of the card are still at the left edge.
  look(500, 0, 1);
  await animationFrames(8);
  expectEqual(frames()[0], frame, "the same frame stays while its card shows");
  look(600, 0, 1);
  await playerGoes("the frame removed once the last of its card has left");
  for (const [x, y] of [[-2_000, 0], [0, 2_000], [0, -2_000]] as const) {
    look(0, 0, 1);
    await playAndWaitForFrame("a new frame");
    look(x, y, 1);
    await playerGoes(`the frame removed after panning to ${x}, ${y}`);
  }
}

/**
 * Zooming out until the card is under 200 pixels wide removes the frame.
 */
export async function zoomOutRemovesFrame(): Promise<void> {
  await startPlayer();
  // 480 board units at 0.45 is 216 pixels: still a player.
  look(0, 0, 0.45);
  await animationFrames(8);
  expectEqual(frames().length, 1, "216 pixels wide still plays");
  look(0, 0, 0.4);
  await playerGoes("the frame removed at 192 pixels wide");
}

/**
 * A camera that is not a camera puts the player away rather than leaving it where it was.
 */
export async function hostileCameraRemovesFrame(): Promise<void> {
  for (const bad of [NaN, Infinity, -Infinity, 0, -1]) {
    await startPlayer();
    look(0, 0, bad);
    await playerGoes(`the frame removed at zoom ${bad}`);
    look(0, 0, 1);
  }
  await startPlayer();
  look(Number.NaN, 0, 1);
  await playerGoes("the frame removed at an x that is not a number");
}
