/// <reference lib="dom" />
/**
 * @module
 * Play steps for zoom steps that glide (#1730, design specification 4.18.4 and 4.18.8 check 4):
 * Ctrl+= glides one level of the ladder over `duration-base`, the zoom passing through the
 * levels between and never stepping back or jumping, and a second press mid glide carries on from
 * where the camera is drawn to the level after; under reduced motion each press lands at once.
 */
import { expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, pressKey, waitForSteadyCamera } from "./gestures.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The largest change in zoom between two frames that still reads as a glide: a tenth.
 */
const MOST_FRAME_STEP = 1.1;

/**
 * One 60 Hz beat in milliseconds: how far the glide's clock moves each frame while it is read.
 */
const BEAT_MS = 1000 / 60;

/**
 * Whether the last four frames of a reading hold one zoom: the camera is at rest.
 */
function atRest(seen: readonly number[]): boolean {
  return seen.length > 4 &&
    seen.slice(-4).every((zoom) => zoom === seen.at(-1));
}

/**
 * Runs `work` with the page's clock moving one beat for each frame drawn, and gives the real clock
 * back after. The glide runs on `performance.now()`, so on a loaded machine whose frames take 100
 * ms a real clock lets one frame carry the whole glide and there is nothing to read; with a beat a
 * frame the glide takes the same twelve frames whatever the machine's speed, which is what a
 * frame sampled check is meant to see. It replaces `performance.now` for the whole page while
 * `work` runs, so every reader of that clock (the scene, the harness waits) sees the beat clock.
 */
async function withBeatClock<Result>(
  work: () => Promise<Result>,
): Promise<Result> {
  const real = performance.now.bind(performance);
  let now = real();
  Object.defineProperty(performance, "now", {
    configurable: true,
    value: () => now,
  });
  let running = true;
  const tick = () => {
    if (!running) return;
    now += BEAT_MS;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  try {
    return await work();
  } finally {
    running = false;
    Reflect.deleteProperty(performance, "now");
  }
}

/**
 * From 100%, two quick Ctrl+= presses glide to 150%: every frame's zoom is at least the last
 * one's and within a tenth of it, the camera passes between 100% and 125% and between 125% and
 * 150%, and lands on exactly 150%. Every frame from before the first press is read, on a clock
 * that moves one beat a frame.
 */
export async function zoomStepsGlideWithoutAJump(): Promise<void> {
  const state = await settledHarness();
  const seen = await withBeatClock(async () => {
    state.setCamera({ ...state.camera(), zoom: 1 });
    await animationFrames(2);
    const zooms: number[] = [state.camera().zoom];
    let reading = true;
    const reader = (async () => {
      while (reading) {
        await animationFrames(1);
        zooms.push(state.camera().zoom);
      }
    })();
    await pressKey("=", { ctrlKey: true });
    await animationFrames(3);
    await pressKey("=", { ctrlKey: true });
    // At most a second of frames after the second press.
    for (let frame = 0; frame < 120 && !atRest(zooms); frame++) {
      await animationFrames(1);
    }
    reading = false;
    await reader;
    return zooms;
  });
  const shown = seen.map((zoom) => zoom.toFixed(3)).join(", ");
  for (let index = 1; index < seen.length; index++) {
    const before = seen[index - 1] ?? 1;
    const after = seen[index] ?? 1;
    expectTrue(after >= before - 1e-9, `the zoom never steps back (${shown})`);
    expectTrue(after / before <= MOST_FRAME_STEP, `no frame jumps (${shown})`);
  }
  expectTrue(
    seen.some((zoom) => zoom > 1.26 && zoom < 1.49),
    `it glided past 125% (${shown})`,
  );
  expectEqual(seen.at(-1), 1.5, "two presses land on exactly 150%");
}

/**
 * Under reduced motion a Ctrl+= press lands on the next level in the next frames, with no
 * zoom between.
 */
export async function zoomStepAtOnceUnderReducedMotion(): Promise<void> {
  const state = await settledHarness();
  await withReducedMotion(async () => {
    state.setCamera({ ...state.camera(), zoom: 1 });
    await animationFrames(2);
    await pressKey("=", { ctrlKey: true });
    await animationFrames(2);
    expectEqual(state.camera().zoom, 1.25, "at 125% at once");
    const after = await waitForSteadyCamera(() => state.camera());
    expectEqual(after.zoom, 1.25, "and it stays there");
  });
}
