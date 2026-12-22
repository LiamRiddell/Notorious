/// <reference lib="dom" />
/**
 * @module
 * The wheel and the touchpad from the audit's Touchpad and mouse wheel table (#21,
 * docs/features/canvas-interactions.md) on the real board, played for the coverage check
 * (#1377): a mouse notch scrolls the board up and down and with Shift from side to side; a
 * touchpad's small deltas scroll both ways at once; line and page deltas count as 16 and 800
 * pixels; Ctrl and the wheel zoom by one step a notch and at most 1.25 times an event for a
 * pinch; the Mouse and Trackpad modes read every wheel as that device; and wheel values too big
 * to be real leave the view finite and inside its zoom range.
 */
import { type Camera, type NavigationMode, type Point } from "@notorious/canvas";
import { expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, clientPoint, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * One wheel event as a play sends it.
 */
interface WheelTurn {
  readonly deltaX?: number;
  readonly deltaY: number;
  readonly deltaMode?: number;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
}

/**
 * Longer than the 120 ms that ends a burst of wheel events (`BURST_GAP_MS`), so the next event
 * is read afresh as a mouse or a touchpad.
 */
const NEW_BURST_MS = 200;

/**
 * Waits until the next wheel event starts a burst of its own.
 */
async function newBurst(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, NEW_BURST_MS));
}

/**
 * The middle of the canvas, where the plays turn the wheel.
 */
function middleOfCanvas(state: HarnessState): Point {
  return { x: state.canvas.clientWidth / 2, y: state.canvas.clientHeight / 2 };
}

/**
 * Sends one wheel event over the middle of the canvas, starting a burst of its own, and answers
 * the camera before it and once it has settled.
 */
async function turn(
  state: HarnessState,
  wheel: WheelTurn,
): Promise<{ before: Camera; after: Camera }> {
  await newBurst();
  const before = await waitForSteadyCamera(() => state.camera());
  state.canvas.dispatchEvent(
    new WheelEvent("wheel", {
      ...clientPoint(state.canvas, middleOfCanvas(state)),
      deltaX: wheel.deltaX ?? 0,
      deltaY: wheel.deltaY,
      deltaMode: wheel.deltaMode ?? 0,
      ctrlKey: wheel.ctrlKey === true,
      shiftKey: wheel.shiftKey === true,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
  await animationFrames(2);
  return { before, after: await waitForSteadyCamera(() => state.camera()) };
}

/**
 * Checks a turn scrolled the view by `x` and `y` screen pixels at the same zoom.
 */
function expectScrolled(
  moved: { before: Camera; after: Camera },
  x: number,
  y: number,
  what: string,
): void {
  const { before, after } = moved;
  expectNear(after.zoom, before.zoom, 1e-9, `${what}: the zoom kept`);
  expectNear((after.x - before.x) * before.zoom, x, 0.5, `${what}: across`);
  expectNear((after.y - before.y) * before.zoom, y, 0.5, `${what}: down`);
}

/**
 * A mouse notch (a whole 100 pixels on one axis) scrolls the board down by it, a notch the other
 * way back up, and with Shift it scrolls sideways instead.
 */
export async function mouseWheelScrolls(): Promise<void> {
  const state = await settledHarness();
  expectScrolled(await turn(state, { deltaY: 100 }), 0, 100, "a notch down");
  expectScrolled(await turn(state, { deltaY: -100 }), 0, -100, "a notch up");
  expectScrolled(await turn(state, { deltaY: 100, shiftKey: true }), 100, 0, "Shift and a notch");
}

/**
 * A touchpad's two-finger scroll, small fractional deltas on both axes, scrolls both ways at once.
 */
export async function touchpadScrollsBothWays(): Promise<void> {
  const state = await settledHarness();
  expectScrolled(await turn(state, { deltaX: 12.5, deltaY: 7.25 }), 12.5, 7.25, "two fingers");
  expectScrolled(await turn(state, { deltaX: -3.5, deltaY: 0 }), -3.5, 0, "two fingers sideways");
}

/**
 * Deltas in lines count 16 pixels a line and deltas in pages 800 pixels a page, as Firefox and a
 * wheel set to scroll a page send them.
 */
export async function lineAndPageDeltas(): Promise<void> {
  const state = await settledHarness();
  expectScrolled(await turn(state, { deltaY: 3, deltaMode: 1 }), 0, 48, "three lines");
  expectScrolled(await turn(state, { deltaY: -1, deltaMode: 2 }), 0, -800, "a page up");
}

/**
 * Ctrl and a mouse notch zoom in by the one step, 1.2, about the pointer; Ctrl and a pinch zoom at
 * once, however far the fingers move in one event at most 1.25 times.
 */
export async function zoomStepIsCapped(): Promise<void> {
  const state = await settledHarness();
  const notch = await turn(state, { deltaY: -100, ctrlKey: true });
  expectNear(notch.after.zoom / notch.before.zoom, 1.2, 1e-3, "one notch zooms by 1.2");
  const pinch = await turn(state, { deltaY: -5_000.5, ctrlKey: true });
  const ratio = pinch.after.zoom / pinch.before.zoom;
  expectTrue(ratio > 1 && ratio <= 1.25 + 1e-6, `one pinch event zooms at most 1.25 (${ratio})`);
  const out = await turn(state, { deltaY: 2.5, ctrlKey: true });
  expectTrue(out.after.zoom < out.before.zoom, "a small pinch apart zooms out a little");
}

/**
 * Mouse reads every wheel as a mouse: a touchpad's scroll on both axes moves the board up and down
 * only. Trackpad reads every wheel as a touchpad: Shift and a notch scrolls down, not sideways.
 * Back on Auto each is read from its own deltas again.
 */
export async function modesReadEveryWheel(): Promise<void> {
  const state = await settledHarness();
  const setMode = (mode: NavigationMode) => state.setNavigationMode(mode);
  setMode("mouse");
  expectScrolled(await turn(state, { deltaX: 10.5, deltaY: 20.5 }), 0, 20.5, "Mouse, two fingers");
  setMode("trackpad");
  expectScrolled(await turn(state, { deltaY: 100, shiftKey: true }), 0, 100, "Trackpad, Shift");
  setMode("auto");
  expectScrolled(await turn(state, { deltaX: 10.5, deltaY: 20.5 }), 10.5, 20.5, "Auto, fingers");
  expectScrolled(await turn(state, { deltaY: 100, shiftKey: true }), 100, 0, "Auto, Shift");
}

/**
 * Checks the camera is finite and its zoom inside 1% to 400%.
 */
function expectSaneCamera(camera: Camera, what: string): void {
  const finite = [camera.x, camera.y, camera.zoom].every((value) => Number.isFinite(value));
  expectTrue(finite, `${what}: a finite camera (${camera.x}, ${camera.y}, ${camera.zoom})`);
  expectTrue(
    camera.zoom >= 0.01 && camera.zoom <= 4,
    `${what}: the zoom in range (${camera.zoom})`,
  );
}

/**
 * Wheel values no device sends: the largest number as a delta pans at most 10,000 pixels, a page
 * delta that overflows to infinity moves nothing, Ctrl with it zooms one step at most, and a
 * camera that is not a number is refused; the view stays finite and inside its zoom range.
 */
export async function hostileWheelKeepsTheView(): Promise<void> {
  const state = await settledHarness();
  const huge = await turn(state, { deltaX: 1e308, deltaY: -1e308 });
  expectSaneCamera(huge.after, "the largest deltas");
  expectTrue(
    Math.abs(huge.after.x - huge.before.x) * huge.before.zoom <= 10_000 + 1,
    "a pan of at most 10,000 pixels",
  );
  const overflow = await turn(state, { deltaY: 1e308, deltaMode: 2 });
  expectScrolled(overflow, 0, 0, "a page delta past infinity");
  for (const deltaY of [1e308, -1e308, 5e-324]) {
    const zoomed = await turn(state, { deltaY, ctrlKey: true });
    expectSaneCamera(zoomed.after, `Ctrl and ${deltaY}`);
    const ratio = zoomed.after.zoom / zoomed.before.zoom;
    expectTrue(ratio >= 1 / 1.25 - 1e-6 && ratio <= 1.25 + 1e-6, `one step at most (${ratio})`);
  }
  const kept = state.camera();
  state.setCamera({ x: Number.NaN, y: 0, zoom: Number.POSITIVE_INFINITY });
  await animationFrames(2);
  expectSaneCamera(state.camera(), "a camera that is not a number");
  expectNear(state.camera().x, kept.x, 1e-9, "the camera kept");
}
