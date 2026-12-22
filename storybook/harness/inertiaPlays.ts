/// <reference lib="dom" />
/**
 * @module
 * Play steps for pan inertia (#1728, design specification 4.18.2 and 4.18.8 check 5): a fast
 * middle drag let go carries the board on and slows to a stop; a press stops it in the same
 * frame; under reduced motion the board stops at the release.
 */
import { expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, dragOnCanvas, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * A fast middle drag from the board's middle to the left, released while it moves.
 */
async function throwLeft(state: HarnessState): Promise<number> {
  const { clientWidth, clientHeight } = state.canvas;
  const from = { x: clientWidth * 0.75, y: clientHeight / 2 };
  const to = { x: clientWidth * 0.25, y: clientHeight / 2 };
  // Paced by the clock: the throw is read from the moves' times, and a slow frame would
  // stretch them past what a throw allows or hold the last one still (#3702).
  await dragOnCanvas(state.canvas, from, to, { button: 1, steps: 6, paceMs: 8 });
  return state.camera().x;
}

/**
 * The camera's left edge each frame for `frames` frames.
 */
async function edgesOver(state: HarnessState, frames: number): Promise<number[]> {
  const seen: number[] = [];
  for (let frame = 0; frame < frames; frame++) {
    seen.push(state.camera().x);
    await animationFrames(1);
  }
  return seen;
}

/**
 * Thrown, the board carries on after the release, each frame by less than the one before, and
 * settles; a press during a second throw stops it in that frame.
 */
export async function panCarriesOnAfterAThrow(): Promise<void> {
  const state = await settledHarness();
  const released = await throwLeft(state);
  const seen = await edgesOver(state, 12);
  const shown = seen.map((x) => x.toFixed(1)).join(", ");
  expectTrue(
    (seen.at(-1) ?? released) > released + 1,
    `the board carried on (${released}: ${shown})`,
  );
  const settled = await waitForSteadyCamera(() => state.camera());
  expectTrue(settled.x > (seen.at(-1) ?? 0) - 1e-6, "and slowed to a stop further on");
  // A second throw, stopped by a press: the camera stays where the press found it.
  await throwLeft(state);
  await animationFrames(1);
  const { clientWidth, clientHeight } = state.canvas;
  state.canvas.dispatchEvent(
    new PointerEvent("pointerdown", {
      clientX: state.canvas.getBoundingClientRect().left + clientWidth / 2,
      clientY: state.canvas.getBoundingClientRect().top + clientHeight / 2,
      button: 1,
      buttons: 4,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  const stoppedAt = state.camera().x;
  const after = await edgesOver(state, 6);
  state.canvas.dispatchEvent(
    new PointerEvent("pointerup", {
      button: 1,
      buttons: 0,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  expectTrue(after.every((x) => Math.abs(x - stoppedAt) < 1e-6), `a press stopped it (${after})`);
}

/**
 * Under reduced motion the board stops where the drag let it go.
 */
export async function panStopsAtTheReleaseUnderReducedMotion(): Promise<void> {
  const state = await settledHarness();
  await withReducedMotion(async () => {
    const released = await throwLeft(state);
    const seen = await edgesOver(state, 8);
    expectTrue(seen.every((x) => Math.abs(x - released) < 1e-6), `no throw (${seen})`);
  });
}
