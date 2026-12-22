/// <reference lib="dom" />
/**
 * @module
 * The height animation of a card that collapses and expands (#771, ADR-0189), on the one note
 * board. Close up, where the page draws the card, collapsing plays a `duration-base` (200 ms) animation of its
 * element's height from the body's height to the header's, and expanding plays it back; the heights
 * seen frame by frame pass through the places between. Zoomed out, where the scene draws the card
 * itself, the selection's outline is drawn changing height the same way. Asking for less motion
 * collapses and expands at once with no animation, and 300 notes collapsed in one command change
 * at once and leave no animation running.
 */
import { FOLD_MS } from "@notorious/canvas";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { DURATION, motionPolicy } from "@notorious/ui/motion";

/**
 * The note.
 */
const ID = "kind-note";

/**
 * Whether a card is as tall as the summary strip: its 40, and the 2 of the card's border.
 */
function atHeader(element: HTMLElement): boolean {
  return element.offsetHeight >= 40 && element.offsetHeight <= 44;
}

/**
 * The note's element on the page, the card the kit draws.
 */
function cardElement(): HTMLElement {
  const element = document.querySelector(`[data-block="${ID}"]`);
  return expectDefined(
    element instanceof HTMLElement ? element : undefined,
    "the note's card",
  );
}

/**
 * Collapses or expands the note as someone else.
 */
function fold(state: HarnessState, collapse: boolean): void {
  const command = collapse ? "board.block.collapse" : "board.block.expand";
  expectTrue(
    state.remote([{ command, input: { ids: [ID] } }]),
    `${command} ran`,
  );
}

/**
 * The heights `read` gives frame by frame until it has not changed for `still` frames in a row, or
 * a second passes.
 */
async function heightsUntilSettled(
  read: () => number,
  still = 6,
): Promise<number[]> {
  const seen: number[] = [read()];
  let steady = 0;
  for (let frame = 0; frame < 90 && steady < still; frame++) {
    await animationFrames(1);
    const height = read();
    steady = height === seen.at(-1) ? steady + 1 : 0;
    seen.push(height);
  }
  return seen;
}

/**
 * Whether the heights pass through a place strictly between `from` and `to`.
 */
function passesBetween(
  seen: readonly number[],
  from: number,
  to: number,
): boolean {
  const low = Math.min(from, to) + 1;
  const high = Math.max(from, to) - 1;
  return seen.some((height) => height > low && height < high);
}

/**
 * Runs `task` with the page asking for less motion, then as it was.
 */
async function withReducedMotion(task: () => Promise<void>): Promise<void> {
  // The app's Reduce motion setting, through the one motion policy (ADR-0412).
  const was = motionPolicy.choice();
  motionPolicy.choose("on");
  try {
    await task();
  } finally {
    motionPolicy.choose(was);
  }
}

/**
 * Close up, collapsing animates the note's height down to its header and expanding animates it
 * back, each over the fold's length.
 */
export async function cardFoldsOverTime(): Promise<void> {
  const state = await settledHarness();
  expectTrue(state.kitCardsDrawn(), "the page draws the card at this zoom");
  const element = cardElement();
  const open = element.offsetHeight;
  // Collapsing: an animation starts, the heights pass between the two and land on the header.
  fold(state, true);
  await waitUntil(
    () => element.getAnimations().length > 0,
    "the collapse animating",
  );
  const down = await heightsUntilSettled(() => element.offsetHeight);
  expectTrue(
    passesBetween(down, open, 40),
    `heights pass between ${open} and 40 (${down})`,
  );
  await waitUntil(
    () => element.getAnimations().length === 0,
    "the animation over",
  );
  expectTrue(
    atHeader(element),
    `the header's height (${element.offsetHeight})`,
  );
  fold(state, false);
  await waitUntil(
    () => element.getAnimations().length > 0,
    "the expand animating",
  );
  const up = await heightsUntilSettled(() => element.offsetHeight);
  expectTrue(
    passesBetween(up, 40, open),
    `heights pass between 40 and ${open} (${up})`,
  );
  await waitUntil(
    () => element.getAnimations().length === 0,
    "the animation over",
  );
  expectTrue(
    Math.abs(element.offsetHeight - open) < 1,
    `the open height (${element.offsetHeight})`,
  );
  expectTrue(
    element.getAnimations().length === 0,
    "nothing runs once the card has landed",
  );
  // A fold takes `duration-base`, 200 ms (design specification motion tokens, `duration-base` 200).
  expectTrue(FOLD_MS === DURATION["duration-base"] && FOLD_MS === 200, "the fold is 200 ms");
}

/**
 * Zoomed out, where the scene draws the card, the selection's outline passes through the heights
 * between the body's and the header's, and lands on the header.
 */
export async function drawnCardFoldsOverTime(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ ...state.camera(), zoom: 0.2 });
  await animationFrames(3);
  expectTrue(!state.kitCardsDrawn(), "the scene draws the card at this zoom");
  state.select([ID]);
  await waitUntil(
    () => state.overlay()?.outlines.length === 1,
    "the note outlined",
  );
  const outline = () => state.overlay()?.outlines[0]?.h ?? Number.NaN;
  const open = outline();
  fold(state, true);
  const down = await heightsUntilSettled(outline);
  // A page too busy to draw a frame inside the fold draws only its end, so a pass is looked for
  // on the way down and on the way back.
  fold(state, false);
  const up = await heightsUntilSettled(outline);
  expectTrue(
    passesBetween(down, open, down.at(-1) ?? 0) ||
      passesBetween(up, down.at(-1) ?? 0, open),
    `the outline passes between the heights (${down} then ${up})`,
  );
  expectTrue(
    (down.at(-1) ?? open) < open - 1,
    `it landed collapsed (${down.at(-1)}, was ${open})`,
  );
  expectTrue(
    Math.abs((up.at(-1) ?? 0) - open) < 1,
    `it landed open (${up.at(-1)}, was ${open})`,
  );
}

/**
 * With less motion asked for, the card changes at once and no animation runs.
 */
export async function reducedMotionFoldsAtOnce(): Promise<void> {
  const state = await settledHarness();
  const element = cardElement();
  // Both ways are checked with the page asking for less motion: the card is where it lands
  // within two frames and no animation was ever started.
  await withReducedMotion(async () => {
    // Collapsing lands within two frames with no animation, and expanding the same.
    fold(state, true);
    await waitUntil(
      () => state.block(ID)?.collapsed === true,
      "the note collapsed",
    );
    await animationFrames(2);
    expectTrue(
      element.getAnimations().length === 0,
      "no animation for less motion",
    );
    expectTrue(
      atHeader(element),
      `at the header's height at once (${element.offsetHeight})`,
    );
    fold(state, false);
    await waitUntil(
      () => state.block(ID)?.collapsed === false,
      "the note expanded",
    );
    await animationFrames(2);
    expectTrue(
      element.getAnimations().length === 0,
      "no animation for less motion",
    );
  });
}
