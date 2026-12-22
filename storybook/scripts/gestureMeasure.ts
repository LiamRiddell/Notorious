/**
 * @module
 * What the probe reads of one gesture (#2926): its frames, the camera before and after it, and how
 * far the camera traveled while it ran, so a gesture that did not really pan or zoom the board is
 * refused (cameraTravel.ts).
 */
import {
  type CameraTravel,
  cameraTravel,
  START_CAMERA_SAMPLES,
  TAKE_CAMERA_SAMPLES,
  travelCounts,
} from "./cameraTravel.ts";
import type { FrameStatistics } from "./frameStatistics.ts";
import { COUNT_PINS, type PinCount, pinCount } from "./pinsDrawn.ts";
import { recordFrames } from "./probeGestures.ts";
import { VIEWPORT } from "./storyMeasures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";
import { delay } from "../../packages/common/module.ts";

/**
 * The harness's camera now, to show a gesture reached the canvas.
 */
const CAMERA = "globalThis.notoriousStoryHarness?.camera() ?? null";

/**
 * A camera as the page reports it.
 */
interface ProbeCamera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * What one gesture measured: its frames, the camera before and after it, and how far the camera
 * traveled while it ran (cameraTravel.ts).
 */
export interface GestureMeasurement {
  readonly frames: FrameStatistics | undefined;
  readonly before: ProbeCamera | null;
  readonly after: ProbeCamera | null;
  readonly travel: CameraTravel | null;
  /**
   * The pins the page held and drew when the gesture began, at the fit, or null when the page did
   * not answer (pinsDrawn.ts).
   */
  readonly pins: PinCount | null;
}

/**
 * Records the frames drawn while `gesture` runs, and the camera each frame.
 */
export async function measure(
  page: PlaywrightPage,
  gesture: () => Promise<void>,
): Promise<GestureMeasurement> {
  const before = await page.evaluate<ProbeCamera | null>(CAMERA);
  const pinsBefore = pinCount(await page.evaluate<unknown>(COUNT_PINS));
  await page.evaluate<boolean>(START_CAMERA_SAMPLES);
  const frames = await recordFrames(page, gesture);
  const samples = await page.evaluate<unknown[]>(TAKE_CAMERA_SAMPLES);
  return {
    frames,
    before,
    after: await page.evaluate<ProbeCamera | null>(CAMERA),
    travel: cameraTravel(Array.isArray(samples) ? samples : []),
    pins: pinsBefore,
  };
}

/**
 * Whether a gesture moved the camera enough to count as a pan, or as a zoom when `zoomed` is
 * asked: it must have traveled a quarter of the viewport, or changed the zoom by a factor of 2
 * (cameraTravel.ts). A press that a button stopped, or a one pixel nudge, is no pan.
 */
export function cameraMoved(measurement: GestureMeasurement, zoomed: boolean): boolean {
  return travelCounts(measurement.travel, zoomed, VIEWPORT);
}

/**
 * A gesture's camera as the report keeps it: where it began and ended, and how far it traveled.
 */
export function cameraReport(measurement: GestureMeasurement, zoomed: boolean): {
  readonly cameraMoved: boolean;
  readonly camera: { readonly before: ProbeCamera | null; readonly after: ProbeCamera | null };
  readonly travel: CameraTravel | null;
} {
  return {
    cameraMoved: cameraMoved(measurement, zoomed),
    camera: { before: measurement.before, after: measurement.after },
    travel: measurement.travel,
  };
}

/**
 * How long each gesture goes on, in milliseconds.
 */
export const GESTURE_MS = 3_000;

/**
 * Drags with the middle button round a circle in the middle of the screen.
 */
export async function panGesture(page: PlaywrightPage): Promise<void> {
  const middle = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 };
  await page.mouse.move(middle.x + 200, middle.y);
  await page.mouse.down({ button: "middle" });
  const started = performance.now();
  // One move every 8 ms, faster than any display draws, so every frame has a pan to show.
  while (performance.now() - started < GESTURE_MS) {
    const angle = ((performance.now() - started) / 1_000) * Math.PI * 2;
    await page.mouse.move(
      middle.x + Math.cos(angle) * 200,
      middle.y + Math.sin(angle) * 200,
    );
    await delay(8);
  }
  await page.mouse.up({ button: "middle" });
}

/**
 * Turns the wheel with Ctrl held: ten notches in, ten out, and again, one every 40 ms.
 */
export async function zoomGesture(page: PlaywrightPage): Promise<void> {
  await page.mouse.move(VIEWPORT.width * 0.4, VIEWPORT.height * 0.45);
  await page.keyboard.down("Control");
  const started = performance.now();
  for (let notch = 0; performance.now() - started < GESTURE_MS; notch++) {
    await page.mouse.wheel(0, Math.floor(notch / 10) % 2 === 0 ? -120 : 120);
    await delay(40);
  }
  await page.keyboard.up("Control");
}
