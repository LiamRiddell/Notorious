/// <reference lib="dom" />
/**
 * @module
 * The long note story's play step (#469): a note of a million characters on a card a million
 * units tall, viewed at the zooms where the scene draws its text, zoomed in and out and moved
 * down it while its lines are still being drawn. The scene must build at most
 * LINE_TEXTS_PER_FRAME Pixi Text objects in any frame, and no frame may stall; before the fix
 * one frame built a Text for every line that fit, about 45,000.
 */
import { type Camera, LINE_TEXTS_PER_FRAME } from "@notorious/canvas";
import { expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The longest a frame may take while the note draws. A frame that builds every line of the note
 * at once takes seconds; one that builds a frame's worth takes a few milliseconds, even with
 * the browser's software renderer.
 */
const LONGEST_FRAME_MS = 500;

/**
 * Waits `count` animation frames and answers the longest time between two of them.
 */
async function longestFrame(count: number): Promise<number> {
  let longest = 0;
  let last = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
  for (let frame = 1; frame < count; frame++) {
    const now = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
    longest = Math.max(longest, now - last);
    last = now;
  }
  return longest;
}

/**
 * The views the play moves through, each a few frames after the last: in and out between 30%
 * (where text is drawn) and 34% (just under the kit cards' level), further down the note, out
 * past the text level and back. A note's card draws only its first 400 lines, 24 units each, so
 * every view is inside the first 9,600 units of the card, where there are lines to draw: a view
 * further down shows an empty card, which checks nothing about the lines (#3710).
 */
const VIEWS: readonly Camera[] = [
  { x: -40, y: -40, zoom: 0.32 },
  { x: -40, y: -40, zoom: 0.3 },
  { x: -40, y: 2_000, zoom: 0.34 },
  { x: -40, y: 4_000, zoom: 0.31 },
  { x: -40, y: 4_000, zoom: 0.2 },
  { x: -40, y: 6_000, zoom: 0.33 },
];

/**
 * Moves through VIEWS while the note's lines draw, and checks that no frame built more than
 * LINE_TEXTS_PER_FRAME Text objects or stalled, and that the lines were drawn at all.
 */
export async function longNoteDrawsWithinBudget(): Promise<void> {
  const state = await settledHarness();
  let longest = 0;
  for (const camera of VIEWS) {
    state.setCamera(camera);
    longest = Math.max(longest, await longestFrame(4));
  }
  // The last view finishes drawing its lines, a frame's worth at a time, so the board is read, and
  // pictured, once nothing is owed: not after a count of frames, which a slow renderer stretches.
  longest = Math.max(longest, await longestFrame(30));
  await waitUntil(() => !state.scene().textPending, "the note's lines in view drawn");
  await animationFrames(2);
  const most = state.mostLineTexts();
  expectTrue(most > 0, "the scene built the note's lines");
  expectTrue(
    most <= LINE_TEXTS_PER_FRAME,
    `a frame built ${most} Text objects, more than ${LINE_TEXTS_PER_FRAME}`,
  );
  expectTrue(
    longest < LONGEST_FRAME_MS,
    `the longest frame took ${longest} ms`,
  );
}
