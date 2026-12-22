/**
 * @module
 * How far a probe gesture really moved the camera (#2926): the page samples the camera every frame
 * while a gesture runs, and these pure functions read the samples into the furthest the camera
 * went from where it began and how much its zoom changed. A pan or a zoom counts for a reading only
 * when it traveled far enough to be a pan or a zoom, so a one pixel nudge, a press that landed on a
 * button that stopped it, or a camera that never moved cannot pass for one: the comment board's
 * first pan reading, 71 frames a second, was a pan that never began.
 *
 * A pan counts when the camera went at least PAN_VIEWPORT_SHARE of the viewport's shorter side
 * (a quarter) from where it began, and a zoom when its largest zoom was at least
 * ZOOM_FACTOR_LEAST (2) times its smallest. The probe's own gestures travel far more: its pan
 * circles 400 screen pixels across and its zoom takes ten notches in and ten out.
 */

/**
 * A camera as the page reports it: where it looks, in board units, and how far it is zoomed in.
 */
export interface CameraSample {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * How far the camera went during a gesture.
 */
export interface CameraTravel {
  /**
   * The furthest the camera's view point went from where it began, in screen pixels at the zoom it
   * began at.
   */
  readonly panPixels: number;
  /**
   * The largest zoom over the smallest, 1 when the zoom never changed.
   */
  readonly zoomFactor: number;
  /**
   * How many usable samples the page sent.
   */
  readonly samples: number;
}

/**
 * The share of the viewport's shorter side a pan must travel to count.
 */
export const PAN_VIEWPORT_SHARE = 0.25;

/**
 * The factor a zoom must change by to count: its largest zoom over its smallest.
 */
export const ZOOM_FACTOR_LEAST = 2;

/**
 * The most samples read, so a hostile page cannot hold the probe up: a minute at 240 Hz.
 */
export const MOST_CAMERA_SAMPLES = 14_400;

/**
 * A travel that moved nothing, which is what no samples read as.
 */
export const NO_TRAVEL: CameraTravel = Object.freeze({
  panPixels: 0,
  zoomFactor: 1,
  samples: 0,
});

/**
 * Whether `value` is a camera: finite numbers for where it looks and a zoom above zero.
 */
export function isCameraSample(value: unknown): value is CameraSample {
  if (typeof value !== "object" || value === null) return false;
  const x: unknown = Reflect.get(value, "x");
  const y: unknown = Reflect.get(value, "y");
  const zoom: unknown = Reflect.get(value, "zoom");
  return typeof x === "number" && Number.isFinite(x) && typeof y === "number" &&
    Number.isFinite(y) && typeof zoom === "number" && Number.isFinite(zoom) &&
    zoom > 0;
}

/**
 * How far the cameras of a gesture traveled. Anything that is not a camera is dropped, and fewer
 * than two cameras traveled nowhere.
 */
export function cameraTravel(samples: readonly unknown[]): CameraTravel {
  const cameras = samples.slice(0, MOST_CAMERA_SAMPLES).filter(isCameraSample);
  const first = cameras[0];
  if (first === undefined || cameras.length < 2) {
    return { ...NO_TRAVEL, samples: cameras.length };
  }
  let furthest = 0;
  let smallest = first.zoom;
  let largest = first.zoom;
  for (const camera of cameras) {
    furthest = Math.max(
      furthest,
      Math.hypot(camera.x - first.x, camera.y - first.y),
    );
    smallest = Math.min(smallest, camera.zoom);
    largest = Math.max(largest, camera.zoom);
  }
  return {
    panPixels: furthest * first.zoom,
    zoomFactor: largest / smallest,
    samples: cameras.length,
  };
}

/**
 * Whether a gesture moved the camera enough to count, as a pan or, when `zoomed`, as a zoom, in a
 * viewport of the size given. No travel, or a viewport that is not a size, counts for nothing.
 */
export function travelCounts(
  travel: CameraTravel | null,
  zoomed: boolean,
  viewport: { readonly width: number; readonly height: number },
): boolean {
  if (travel === null) return false;
  if (zoomed) {
    return Number.isFinite(travel.zoomFactor) &&
      travel.zoomFactor >= ZOOM_FACTOR_LEAST;
  }
  if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)) {
    return false;
  }
  const shorter = Math.min(viewport.width, viewport.height);
  if (!(shorter > 0)) return false;
  return Number.isFinite(travel.panPixels) &&
    travel.panPixels >= shorter * PAN_VIEWPORT_SHARE;
}

/**
 * The page script that starts sampling the camera each frame, and the one that stops and answers
 * the samples taken. The sampler stops on its own when the list is taken.
 */
export const START_CAMERA_SAMPLES = `(() => {
  const samples = [];
  globalThis.notoriousProbeCameras = samples;
  const sample = () => {
    if (globalThis.notoriousProbeCameras !== samples) return;
    const camera = globalThis.notoriousStoryHarness?.camera();
    if (camera !== undefined && samples.length < ${MOST_CAMERA_SAMPLES}) {
      samples.push({ x: camera.x, y: camera.y, zoom: camera.zoom });
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
  return true;
})()`;

/**
 * Stops sampling and answers the cameras sampled.
 */
export const TAKE_CAMERA_SAMPLES = `(() => {
  const samples = globalThis.notoriousProbeCameras ?? [];
  globalThis.notoriousProbeCameras = null;
  return samples;
})()`;
