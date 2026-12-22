/**
 * @module
 * Smooth zoom: eases the camera towards a target zoom anchored at a screen point, a little
 * each frame, so a mouse wheel notch glides instead of jumping. The motion is two numbers and a
 * point, and every function is pure: the renderer keeps the motion, steps it with the
 * milliseconds since the last frame and draws the camera it gets back.
 *
 * The easing is exponential in the logarithm of the zoom, so each frame closes the same share
 * of the remaining distance and zooming in and out feel alike. A new wheel notch mid-motion
 * multiplies the target and moves the anchor to the latest pointer; the camera carries on from
 * where it is, so there is no jump and no stutter.
 */

import { motionPolicy } from "@notorious/ui/motion";
import { type Camera, clampZoom, ladderStep, type Point, screenToBoard, zoomAt } from "./camera.ts";

/**
 * A zoom in progress: where the zoom is heading and the screen point that stays still.
 */
export interface ZoomMotion {
  /**
   * The zoom the camera eases towards, always between MIN_ZOOM and MAX_ZOOM.
   */
  readonly targetZoom: number;
  /**
   * The screen point, in pixels, whose board point stays under it: the latest pointer.
   */
  readonly anchor: Point;
}

/**
 * The time constant of the easing, in milliseconds: each 23 ms closes all but 1/e (37%) of the
 * remaining zoom. One 1.2 step settles to within 0.1% in about 120 ms, since
 * `23 * ln(ln(1.2) / 0.001)` is 120.
 */
export const ZOOM_EASING_TIME_CONSTANT_MS = 23;

/**
 * How close to the target zoom, as a share of it, counts as settled: 0.1%.
 */
export const ZOOM_SETTLED_TOLERANCE = 0.001;

/**
 * A camera with every field finite: a position that is not finite becomes 0 and the zoom is
 * kept within its limits, so a broken camera never turns into NaN downstream. Something that
 * is not an object at all becomes the camera at the origin at zoom 1.
 */
function finiteCamera(camera: Camera): Camera {
  if (typeof camera !== "object" || camera === null) return { x: 0, y: 0, zoom: 1 };
  return {
    x: Number.isFinite(camera.x) ? camera.x : 0,
    y: Number.isFinite(camera.y) ? camera.y : 0,
    zoom: clampZoom(camera.zoom),
  };
}

/**
 * Whether a camera has every field finite and a zoom within its limits, so stepping it would
 * change nothing but the zoom.
 */
function isUsableCamera(camera: Camera): boolean {
  return typeof camera === "object" && camera !== null && Number.isFinite(camera.x) &&
    Number.isFinite(camera.y) && clampZoom(camera.zoom) === camera.zoom;
}

/**
 * The motion's target zoom, or null when the motion is missing or its target is not a
 * positive finite number, in which case there is nothing to ease towards.
 */
function targetZoomOf(motion: ZoomMotion | null | undefined): number | null {
  if (typeof motion !== "object" || motion === null) return null;
  const target = motion.targetZoom;
  if (typeof target !== "number" || !Number.isFinite(target) || target <= 0) return null;
  return clampZoom(target);
}

/**
 * Whether a screen point has finite coordinates.
 */
function isFinitePoint(point: Point | null | undefined): point is Point {
  return typeof point === "object" && point !== null && Number.isFinite(point.x) &&
    Number.isFinite(point.y);
}

/**
 * Starts a zoom by `factor` at the screen point `anchor`, or retargets one in progress.
 *
 * With a motion in progress the factor multiplies its target, not the camera's current zoom,
 * so three quick notches reach exactly 1.2 cubed however far the camera has eased. The target
 * is clamped each time, so notches past MAX_ZOOM do not pile up and a notch the other way
 * turns back at once. The anchor becomes the latest pointer.
 *
 * A motion that has already settled, or whose target is unreadable, is ignored and the zoom
 * starts from the camera, so a caller that kept an old motion does not jump the zoom back to
 * it. Anything else that moves the zoom mid-motion (a pinch, a fit) should drop the motion. A
 * factor that is not a positive finite number leaves the target where it is; a missing anchor
 * is kept as not finite, which stepZoomMotion settles at once.
 */
export function startZoomMotion(
  camera: Camera,
  anchor: Point,
  factor: number,
  motion: ZoomMotion | null = null,
): ZoomMotion {
  const current = finiteCamera(camera);
  const target = targetZoomOf(motion);
  const running = target !== null && motion !== null && !isZoomMotionSettled(current, motion);
  const base = running ? target : current.zoom;
  const usableFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  // A copy, so the caller reusing its pointer object cannot move the anchor later.
  const point = typeof anchor === "object" && anchor !== null
    ? { x: anchor.x, y: anchor.y }
    : { x: Number.NaN, y: Number.NaN };
  return { targetZoom: clampZoom(base * usableFactor), anchor: point };
}

/**
 * Starts a zoom notch by `factor` at `anchor` as `startZoomMotion` does, heading first for the
 * zoom a flight is bound for when `flightZoom` is a positive finite number (a zoom step's glide
 * that the notch cuts short), so Ctrl and the wheel during a step zoom on from the step's target,
 * not from the camera drawn now (#2591, #1405). A flight's zoom wins over a motion that was under
 * way, as the later of the two began.
 */
export function zoomNotch(
  camera: Camera,
  anchor: Point,
  factor: number,
  motion: ZoomMotion | null = null,
  flightZoom?: number,
): ZoomMotion {
  const flying = typeof flightZoom === "number" && Number.isFinite(flightZoom) && flightZoom > 0;
  const heading = flying ? { targetZoom: flightZoom, anchor } : motion;
  return startZoomMotion(camera, anchor, factor, heading);
}

/**
 * Whether the camera has reached the motion's target zoom, within 0.1%, so the caller can stop
 * stepping. A missing motion, or one whose target is not a positive finite number, counts as
 * settled because there is nothing to ease towards. A camera with a field that is not finite,
 * or a zoom outside its limits, is not settled, because one more step repairs it.
 */
export function isZoomMotionSettled(camera: Camera, motion: ZoomMotion): boolean {
  const target = targetZoomOf(motion);
  if (target === null) return true;
  if (!isUsableCamera(camera)) return false;
  return Math.abs(camera.zoom / target - 1) <= ZOOM_SETTLED_TOLERANCE;
}

/**
 * The camera `elapsedMs` milliseconds further into the motion: the zoom moves towards the
 * target by `1 - exp(-elapsedMs / 23)` of the remaining distance, measured on a logarithmic
 * scale, and the board point under the anchor stays under it.
 *
 * Once within 0.1% the camera lands exactly on the target zoom, so callers can stop
 * animating, and a camera already exactly at the target comes back unchanged. An elapsed time
 * or anchor that is not finite settles at the target at once (a broken anchor zooms about the
 * screen's top left corner). A negative elapsed time changes nothing, and so does a missing
 * motion or one whose target is not a positive finite number. A broken camera is repaired
 * first: a position that is not finite becomes 0 and the zoom is clamped. The result is never
 * NaN.
 */
export function stepZoomMotion(camera: Camera, motion: ZoomMotion, elapsedMs: number): Camera {
  const start = finiteCamera(camera);
  const target = targetZoomOf(motion);
  if (target === null || start.zoom === target) return start;
  const anchor = isFinitePoint(motion.anchor) ? motion.anchor : null;
  if (anchor === null) return zoomAround(start, { x: 0, y: 0 }, target);
  if (typeof elapsedMs !== "number" || !Number.isFinite(elapsedMs)) {
    return zoomAround(start, anchor, target);
  }
  if (elapsedMs <= 0) return start;

  // Interpolate the logarithm of the zoom, so a step in and a step out take the same time.
  const remaining = Math.log(target / start.zoom);
  // Under reduced motion the camera lands on its target in the first step: it jumps.
  const share = motionPolicy.reduced()
    ? 1
    : 1 - Math.exp(-elapsedMs / ZOOM_EASING_TIME_CONSTANT_MS);
  const next = start.zoom * Math.exp(remaining * share);
  const settled = Math.abs(next / target - 1) <= ZOOM_SETTLED_TOLERANCE;
  return zoomAround(start, anchor, settled ? target : next);
}

/**
 * The camera at exactly `zoom`, keeping the board point under `anchor` where it is. An anchor
 * so far off screen that its board point overflows zooms about the top left corner instead.
 */
function zoomAround(camera: Camera, anchor: Point, zoom: number): Camera {
  const zoomed = zoomAt(camera, anchor, zoom / camera.zoom);
  // Division and multiplication can leave the zoom one rounding step off; place it exactly.
  const exact = zoomed.zoom === zoom ? zoomed : {
    x: camera.x + anchor.x / camera.zoom - anchor.x / zoom,
    y: camera.y + anchor.y / camera.zoom - anchor.y / zoom,
    zoom,
  };
  if (Number.isFinite(exact.x) && Number.isFinite(exact.y)) return exact;
  return { x: camera.x, y: camera.y, zoom };
}

/**
 * The eased zoom one step along the ladder (#157) from `heading`, the zoom the camera is heading
 * for, about the screen point `anchor`: retargeting `motion` when it is under way, so quick
 * presses each land exactly one step further. Null at the end of the ladder.
 */
export function ladderMotion(
  camera: Camera,
  heading: number,
  direction: "in" | "out",
  anchor: Point,
  motion: ZoomMotion | null = null,
): ZoomMotion | null {
  const next = ladderStep(heading, direction);
  if (next === null) return null;
  const current = finiteCamera(camera);
  const running = motion !== null && !isZoomMotionSettled(current, motion);
  const base = running ? targetZoomOf(motion) ?? current.zoom : current.zoom;
  return startZoomMotion(current, anchor, next / base, running ? motion : null);
}

/**
 * A glide of the camera from one view to another, from a moment on, over `duration`
 * milliseconds (design specification 5.5.2): a fit, a zoom to the selection or a camera glide
 * over `duration-slow`, a zoom step over `duration-base`.
 */
export interface Flight {
  readonly from: Camera;
  readonly to: Camera;
  readonly start: number;
  readonly duration: number;
  /**
   * The screen point a zoom step keeps still (#1730): the pointer, or the visible board's middle;
   * absent for a glide that moves the middle of the screen in a straight line.
   */
  readonly anchor?: Point;
}

/**
 * Where a glide has the camera at `now` on a screen of `size`, the curve `ease` (`ease-out-soft`)
 * giving how far along it is: the zoom changes in its logarithm, so each step of the ladder feels
 * the same size, and either the anchor's board point stays under the anchor every frame or the
 * middle of the screen moves in a straight line by the same share. Landed on `to` once its time
 * is up, or at once for a glide of no time (reduced motion).
 */
export function flightCamera(
  flight: Flight,
  now: number,
  size: { readonly width: number; readonly height: number },
  ease: (progress: number) => number,
): { readonly camera: Camera; readonly landed: boolean } {
  const progress = flight.duration > 0 ? (now - flight.start) / flight.duration : 1;
  if (!(progress < 1)) return { camera: flight.to, landed: true };
  const eased = ease(Math.max(0, progress));
  const zoom = flight.from.zoom * (flight.to.zoom / flight.from.zoom) ** eased;
  const anchor = flight.anchor;
  if (anchor !== undefined && isFinitePoint(anchor)) {
    // The anchor's board point, read from where the glide began, stays under the anchor.
    const pinned = screenToBoard(flight.from, anchor);
    return {
      camera: { x: pinned.x - anchor.x / zoom, y: pinned.y - anchor.y / zoom, zoom },
      landed: false,
    };
  }
  const { width, height } = size;
  const middle = (camera: Camera) => ({
    x: camera.x + width / camera.zoom / 2,
    y: camera.y + height / camera.zoom / 2,
  });
  const from = middle(flight.from);
  const to = middle(flight.to);
  const x = from.x + (to.x - from.x) * eased;
  const y = from.y + (to.y - from.y) * eased;
  return { camera: { x: x - width / zoom / 2, y: y - height / zoom / 2, zoom }, landed: false };
}

/**
 * The glide one step along the zoom ladder (#157, #1730) from `heading`, the zoom the camera is
 * heading for, about the screen point `anchor`, starting from `camera` where it is now at `now`
 * (interrupt safe: a second press mid glide starts from the camera drawn, one step past the
 * first press's level). Null at the end of the ladder.
 */
export function ladderFlight(
  camera: Camera,
  heading: number,
  direction: "in" | "out",
  anchor: Point,
  timing: { readonly now: number; readonly duration: number },
): Flight | null {
  const next = ladderStep(heading, direction);
  if (next === null) return null;
  const from = finiteCamera(camera);
  const to = zoomAround(from, anchor, next);
  return {
    from,
    to,
    start: timing.now,
    duration: timing.duration,
    anchor: { x: anchor.x, y: anchor.y },
  };
}
