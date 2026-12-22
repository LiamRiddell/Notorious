/// <reference lib="dom" />
/**
 * @module
 * How fast the context toolbar shows and how still it keeps (design 4.4.1, #1794): the bar is
 * visible within 42 ms of the press that selects, and a scripted session of Shift, a slow wheel
 * pan and a deselect never shows it between two wheel ticks or hides it for a lone Shift.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey, wheelOnCanvas } from "./gestures.ts";
import { selectAndSeeToolbar, toolbarShown } from "./toolbarPlays.ts";

/**
 * The longest a press may take to show the bar, in milliseconds (the reference whiteboard's 42 ms).
 */
const SHOW_BUDGET_MS = 42;

/**
 * How many presses the show time is read over.
 */
const PRESSES = 20;

/**
 * The milliseconds from a press on `id` to the first frame that draws the bar, with the board's
 * own pointer events.
 */
async function pressToShown(id: string): Promise<number> {
  const state = await settledHarness();
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  const started = performance.now();
  const pressing = clickOnCanvas(state.canvas, middle);
  let shown = false;
  while (!shown) {
    await animationFrames(1);
    shown = toolbarShown();
    if (performance.now() - started > 1000) break;
  }
  const took = performance.now() - started;
  await pressing;
  expectTrue(shown, `the bar shown after a press on ${id}`);
  return took;
}

/**
 * Twenty presses on a sticky, each after Escape took the bar away: the bar is drawn within the
 * budget for the middle press, and the slowest is named in the message if it is not.
 */
export async function toolbarShowsWithinTheBudget(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-sticky");
  const times: number[] = [];
  for (let press = 0; press < PRESSES; press++) {
    await pressKey("Escape");
    await waitUntil(() => !toolbarShown(), "the bar taken away");
    times.push(await pressToShown("kind-sticky"));
  }
  const sorted = [...times].sort((one, other) => one - other);
  const median = sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
  expectTrue(
    median <= SHOW_BUDGET_MS,
    `the median press to bar was ${
      median.toFixed(1)
    } ms, over ${PRESSES} presses, against ${SHOW_BUDGET_MS} (slowest ${
      (sorted[sorted.length - 1] ?? Number.NaN).toFixed(1)
    })`,
  );
}

/**
 * Samples whether the bar shows on every frame for `milliseconds`.
 */
async function sampleFor(milliseconds: number): Promise<boolean[]> {
  const samples: boolean[] = [];
  const started = performance.now();
  while (performance.now() - started < milliseconds) {
    samples.push(toolbarShown());
    await animationFrames(1);
  }
  return samples;
}

/**
 * Counts the changes between showing and hiding in `samples`.
 */
function changes(samples: readonly boolean[]): number {
  return samples.filter((shown, index) => index > 0 && shown !== samples[index - 1]).length;
}

/**
 * A scripted session: Shift alone changes nothing, a slow wheel pan hides the bar once and it
 * comes back once after the pan, never between two ticks.
 */
export async function toolbarStaysStillInASession(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-sticky");
  // A tap on Shift, as in Shift and click: the bar does not leave.
  const during = sampleFor(250);
  await pressKey("Shift", { shiftKey: true });
  const tap = await during;
  expectTrue(tap.every(Boolean), "the bar stays through a tap on Shift");
  // Six wheel ticks 100 ms apart, the bar's settle after the last one.
  const pan = sampleFor(100 * 6 + 600);
  const middle = expectDefined(state.blockOnScreen("kind-sticky"), "the sticky");
  for (let tick = 0; tick < 6; tick++) {
    await wheelOnCanvas(state.canvas, middle, 30);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const samples = await pan;
  // Shown, then hidden through every tick, then shown again: at most those two changes.
  expectTrue(
    changes(samples) <= 2,
    `the bar changed ${changes(samples)} times in a slow pan, at most 2 (hide once, show once)`,
  );
  await waitUntil(toolbarShown, "the bar back after the pan");
  await pressKey("Escape");
  await waitUntil(() => !toolbarShown(), "the bar gone with the selection");
}
