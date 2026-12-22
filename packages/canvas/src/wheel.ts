/**
 * @module
 * Wheel and touchpad navigation: turns each browser wheel event into a pan or a zoom, the way
 * the reference whiteboard does on Windows (Chromium and WebView2) and on macOS. A mouse wheel
 * zooms at the pointer by a fixed step, a touchpad two-finger scroll pans in both axes, and Ctrl or
 * Meta with the wheel (which is also how a touchpad pinch arrives) always zooms. The browser does
 * not say which device sent an event, so the classifier reads it from the shape of the deltas and
 * keeps that reading for a whole burst of events. Nothing here touches the DOM, so every rule is
 * tested with plain numbers.
 *
 * Safari and WKWebView on macOS send a trackpad pinch as `gesturechange` events, not as Ctrl
 * with the wheel, so a pinch there has its own handler beside this one (sceneListeners.ts),
 * which reads each event's `scale` through `gestureZoomFactor` below.
 */

/**
 * The parts of a browser `WheelEvent` the classifier reads. `time` is `event.timeStamp`, in
 * milliseconds. `wheelDeltaY` is the legacy Chromium and Safari field, given when present.
 */
export interface WheelInput {
  /**
   * Horizontal scroll distance, in the unit `deltaMode` names; positive scrolls right.
   */
  readonly deltaX: number;
  /**
   * Vertical scroll distance, in the unit `deltaMode` names; positive scrolls down.
   */
  readonly deltaY: number;
  /**
   * The unit of the deltas: 0 is pixels, 1 is lines and 2 is pages, as in `WheelEvent`.
   */
  readonly deltaMode: number;
  /**
   * Whether Ctrl was held. A touchpad pinch also arrives with this set.
   */
  readonly ctrlKey: boolean;
  /**
   * Whether Meta (Command on macOS, the Windows key on Windows) was held.
   */
  readonly metaKey: boolean;
  /**
   * Whether Shift was held, which turns a mouse wheel into a horizontal pan.
   */
  readonly shiftKey: boolean;
  /**
   * The legacy vertical delta, 120 per mouse notch in Chromium whatever the display scale.
   */
  readonly wheelDeltaY?: number;
  /**
   * When the event happened, in milliseconds, from `event.timeStamp`.
   */
  readonly time: number;
}

/**
 * What one wheel event asks the camera to do.
 *
 * A pan's `dx` and `dy` are the screen pixels the view moves over the board, with the sign of
 * the scroll: positive `dy` shows what lies below. Apply it as `pan(camera, -dx, -dy)`, since
 * `pan` in ./camera.ts moves the content the way a drag does.
 *
 * A zoom's `factor` multiplies the zoom at the pointer; above 1 zooms in. `smooth` says whether
 * the step should be eased over a few frames (a mouse notch) or applied at once (a pinch, which
 * already arrives as many small events).
 */
export type WheelIntent =
  | { readonly kind: "pan"; readonly dx: number; readonly dy: number }
  | { readonly kind: "zoom"; readonly factor: number; readonly smooth: boolean };

/**
 * Which device the person navigates with: "auto" reads it from each burst of events, "mouse"
 * treats every unmodified wheel as a mouse wheel and "trackpad" treats it as a touchpad pan.
 */
export type NavigationMode = "auto" | "mouse" | "trackpad";

/**
 * What a mouse wheel with no modifier does: "pans" the board (the default, as the reference
 * whiteboard's does), or "zooms" it at the pointer, Shift with it then panning sideways (design
 * specification 4.18.7). A touchpad's two-finger scroll pans in both, and Ctrl or Meta zooms in
 * both.
 */
export type WheelChoice = "pans" | "zooms";

/**
 * Pixels per line when `deltaMode` is 1, the line height browsers use for wheel scrolling.
 */
export const LINE_HEIGHT_PIXELS = 16;

/**
 * Pixels per page when `deltaMode` is 2, about one screen of a laptop display.
 */
export const PAGE_HEIGHT_PIXELS = 800;

/**
 * The zoom factor of one mouse wheel notch, the step the reference whiteboard uses.
 */
export const MOUSE_ZOOM_STEP = 1.2;

/**
 * How strongly a pinch zooms: an event with `deltaY` of `d` zooms by `exp(-d * 0.01)`.
 */
export const PINCH_ZOOM_SENSITIVITY = 0.01;

/**
 * The most one pinch event zooms by, in or out, so a hostile or glitched delta cannot jump.
 */
export const MAX_PINCH_ZOOM_PER_EVENT = 1.25;

/**
 * Events less than this many milliseconds apart belong to one burst and keep one device.
 */
export const BURST_GAP_MS = 120;

/**
 * The legacy `wheelDeltaY` of one mouse notch.
 */
export const WHEEL_DELTA_PER_NOTCH = 120;

/**
 * The ratio of `wheelDeltaY` to `deltaY` that Chromium and Safari on macOS give every pixel
 * event, a trackpad's included: there the legacy field is derived from the pixel delta and
 * says nothing about notches.
 */
export const DERIVED_LEGACY_DELTA_RATIO = -3;

/**
 * The smallest pixel delta read as a mouse notch. Touchpads send many small deltas; a mouse
 * sends 100 per notch at 100% display scale and more at higher scales.
 */
export const MOUSE_NOTCH_MINIMUM_PIXELS = 50;

/**
 * The most one event pans on either axis, in screen pixels. Real events stay under one page;
 * the limit keeps a hostile delta from moving the camera to where board coordinates lose
 * precision.
 */
export const MAX_PAN_PER_EVENT = 10_000;

/**
 * The device a burst of wheel events came from.
 */
type WheelDevice = "mouse" | "touchpad";

/**
 * Wheel deltas converted to pixels.
 */
interface PixelDeltas {
  readonly x: number;
  readonly y: number;
}

/**
 * Converts one wheel delta to pixels: lines (mode 1) are 16 pixels and pages (mode 2) are 800.
 * Any other mode counts as pixels. Returns NaN for a delta that is not a finite number or that
 * overflows on conversion, so the caller refuses it.
 */
export function wheelDeltaInPixels(delta: number, deltaMode: number): number {
  if (typeof delta !== "number" || !Number.isFinite(delta)) return Number.NaN;
  const scale = deltaMode === 1 ? LINE_HEIGHT_PIXELS : deltaMode === 2 ? PAGE_HEIGHT_PIXELS : 1;
  const pixels = delta * scale;
  if (!Number.isFinite(pixels)) return Number.NaN;
  // Negative zero would leak into intents and compare unequal under Object.is.
  return pixels === 0 ? 0 : pixels;
}

/**
 * Whether the legacy `wheelDeltaY` marks a mouse notch: a nonzero multiple of 120 that is not
 * exactly -3 times `deltaY`. Chromium and Safari on macOS derive the field that way from every
 * pixel delta, so without the second rule a trackpad event with a `deltaY` of 40 (legacy -120)
 * would read as a notch.
 */
function hasNotchLegacyDelta(input: WheelInput): boolean {
  const legacy = input.wheelDeltaY;
  if (typeof legacy !== "number" || !Number.isFinite(legacy) || legacy === 0) return false;
  return legacy % WHEEL_DELTA_PER_NOTCH === 0 &&
    legacy !== DERIVED_LEGACY_DELTA_RATIO * input.deltaY;
}

/**
 * Whether one event, on its own, looks like a mouse wheel notch rather than a touchpad.
 *
 * - A delta in lines or pages is a mouse: touchpads always report pixels. Firefox reports a
 *   notch as 3 lines, 48 pixels, which the pixel rule below would miss.
 * - A `wheelDeltaY` that is a nonzero multiple of 120 is a mouse: Chromium reports 120 per
 *   notch whatever the display scale, while `deltaY` grows with the scale (125, 150). On
 *   macOS the field is always -3 times `deltaY`, a trackpad's included, so that case says
 *   nothing and falls through to the pixel rule.
 * - A pixel delta on one axis only, whole and at least 50, is a mouse: a touchpad sends small,
 *   often fractional deltas, usually on both axes.
 *
 * Chromium on Windows moves the delta to `deltaX` when Shift is held, so with Shift and a zero
 * `deltaY` the horizontal axis is read as the wheel's axis. Anything that is not an object is
 * not a mouse.
 */
export function looksLikeMouseWheel(input: WheelInput): boolean {
  if (typeof input !== "object" || input === null) return false;
  if (input.deltaMode === 1 || input.deltaMode === 2) return true;
  if (hasNotchLegacyDelta(input)) return true;
  const x = wheelDeltaInPixels(input.deltaX, input.deltaMode);
  const y = wheelDeltaInPixels(input.deltaY, input.deltaMode);
  if (Number.isNaN(x) || Number.isNaN(y)) return false;
  const swapped = input.shiftKey === true && y === 0;
  const along = swapped ? x : y;
  const across = swapped ? y : x;
  return across === 0 && Math.abs(along) >= MOUSE_NOTCH_MINIMUM_PIXELS && Number.isInteger(along);
}

/**
 * A pan of nothing: the answer to an event that cannot be read.
 */
function zeroPan(): WheelIntent {
  return { kind: "pan", dx: 0, dy: 0 };
}

/**
 * A pan by the given pixels, each axis kept within MAX_PAN_PER_EVENT.
 */
function clampedPan(dx: number, dy: number): WheelIntent {
  const limit = (value: number) => Math.min(MAX_PAN_PER_EVENT, Math.max(-MAX_PAN_PER_EVENT, value));
  return { kind: "pan", dx: limit(dx), dy: limit(dy) };
}

/**
 * The delta along the wheel's axis: `deltaY`, or `deltaX` when Chromium moved it there because
 * Shift was held (or a tilt wheel sent it).
 */
function wheelAxisDelta(deltas: PixelDeltas): number {
  return deltas.y !== 0 ? deltas.y : deltas.x;
}

/**
 * The fixed zoom step for one mouse notch: in for a scroll up, out for a scroll down.
 */
function mouseStepZoom(delta: number): WheelIntent {
  if (delta === 0) return { kind: "zoom", factor: 1, smooth: false };
  return { kind: "zoom", factor: delta < 0 ? MOUSE_ZOOM_STEP : 1 / MOUSE_ZOOM_STEP, smooth: true };
}

/**
 * The zoom for one pinch event: proportional to the delta, applied at once because a pinch
 * already arrives as a stream of small events, and kept within MAX_PINCH_ZOOM_PER_EVENT.
 */
function pinchZoom(delta: number): WheelIntent {
  const limit = Math.log(MAX_PINCH_ZOOM_PER_EVENT);
  const exponent = Math.min(limit, Math.max(-limit, -delta * PINCH_ZOOM_SENSITIVITY));
  return { kind: "zoom", factor: Math.exp(exponent), smooth: false };
}

/**
 * The zoom factor for a `gesturechange` event: `scale` is the total scale since the gesture
 * began, so the step is `scale / previous`, kept within MAX_PINCH_ZOOM_PER_EVENT in either
 * direction. A scale or previous scale that is not a finite number above zero (0, NaN,
 * Infinity, a negative) gives 1, no zoom, so a glitched event cannot blank or fling the view.
 */
export function gestureZoomFactor(previous: number, scale: number): number {
  const valid = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0;
  if (!valid(previous) || !valid(scale)) return 1;
  const ratio = scale / previous;
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  return Math.min(MAX_PINCH_ZOOM_PER_EVENT, Math.max(1 / MAX_PINCH_ZOOM_PER_EVENT, ratio));
}

/**
 * Whether a value is one of the three navigation modes.
 */
function isNavigationMode(value: unknown): value is NavigationMode {
  return value === "auto" || value === "mouse" || value === "trackpad";
}

/**
 * Reads wheel events as pans and zooms. It keeps a little state: the device of the current
 * burst, so a touchpad's large momentum events late in a scroll are not misread as mouse
 * notches. Make one per canvas and pass it every wheel event in order.
 */
export class WheelClassifier {
  /**
   * Which device unmodified wheel events are read as.
   */
  readonly mode: NavigationMode;

  /**
   * What a mouse wheel with no modifier does.
   */
  readonly choice: WheelChoice;

  /**
   * The device of the current burst, or null before the first event.
   */
  #burstDevice: WheelDevice | null = null;

  /**
   * When the last event arrived, in milliseconds; minus infinity when there is none to join.
   */
  #lastTime = Number.NEGATIVE_INFINITY;

  /**
   * Makes a classifier. An unknown mode counts as "auto".
   */
  constructor(mode: NavigationMode = "auto", choice: WheelChoice = "pans") {
    this.mode = isNavigationMode(mode) ? mode : "auto";
    this.choice = choice === "zooms" ? "zooms" : "pans";
  }

  /**
   * Reads one wheel event, following the reference whiteboard's rules as the owner settled them
   * (ADR-0074):
   *
   * - Ctrl or Meta always zooms, since browsers send a touchpad pinch as Ctrl with the wheel
   *   and people expect Ctrl with a mouse wheel to zoom. A pinch zooms at once by
   *   `exp(-deltaY * 0.01)` and ignores `deltaX`, because a pinch only ever moves `deltaY` and
   *   a sideways swipe with Ctrl held is not a pinch. A mouse notch zooms at the pointer by the
   *   fixed 1.2 step, eased.
   * - A touchpad scroll pans in both axes, because two fingers move freely over the board.
   * - A mouse wheel with Shift pans horizontally, the convention for wide content. Chromium on
   *   Windows has already moved the delta to `deltaX`; other browsers leave it on `deltaY`.
   * - A mouse wheel with no modifier pans vertically, as the reference whiteboard does by default
   * with a mouse, and
   *   never zooms. A tilt wheel (only `deltaX`) pans horizontally.
   *
   * The mode (Auto, Mouse or Trackpad) decides only which device a burst is read as, and so
   * whether it pans on both axes or on one. The wheel choice decides what a mouse wheel with no
   * modifier does: with "zooms" it zooms at the pointer by the fixed step, and Shift pans it
   * sideways; with "pans", the default, it never zooms. A touchpad pans in both choices.
   *
   * An event whose deltas are not finite numbers is refused as a zero pan.
   */
  classify(input: WheelInput): WheelIntent {
    if (typeof input !== "object" || input === null) return zeroPan();
    const deltas = {
      x: wheelDeltaInPixels(input.deltaX, input.deltaMode),
      y: wheelDeltaInPixels(input.deltaY, input.deltaMode),
    };
    if (Number.isNaN(deltas.x) || Number.isNaN(deltas.y)) return zeroPan();

    const detected = this.#deviceFor(input);
    const device = this.mode === "mouse"
      ? "mouse"
      : this.mode === "trackpad"
      ? "touchpad"
      : detected;
    // Ctrl or Command zooms about the pointer: a mouse notch by one eased step, a pinch (which
    // browsers send as Ctrl and the wheel) at once.
    // The device is read from the event itself here, whatever the mode: a pinch is always a
    // pinch, and a notch with Ctrl always a step.
    if (input.ctrlKey === true || input.metaKey === true) {
      if (detected !== "mouse") return pinchZoom(deltas.y);
      return mouseStepZoom(wheelAxisDelta(deltas));
    }
    // Otherwise the wheel scrolls, as in the reference whiteboard: a touchpad freely on both axes,
    // a mouse wheel up and down, and with Shift from side to side.
    if (device === "touchpad") return clampedPan(deltas.x, deltas.y);
    if (input.shiftKey === true) return clampedPan(wheelAxisDelta(deltas), 0);
    if (this.choice === "zooms" && deltas.y !== 0) return mouseStepZoom(deltas.y);
    if (deltas.y === 0) return clampedPan(deltas.x, 0);
    return clampedPan(0, deltas.y);
  }

  /**
   * The device for this event: the burst's device when the event follows the last one by less
   * than BURST_GAP_MS, otherwise read afresh from the event. A time that is not finite, or
   * that runs backwards, starts a new burst.
   */
  #deviceFor(input: WheelInput): WheelDevice {
    const time = input.time;
    const gap = typeof time === "number" ? time - this.#lastTime : Number.NaN;
    const continues = this.#burstDevice !== null && Number.isFinite(gap) && gap >= 0 &&
      gap < BURST_GAP_MS;
    const device: WheelDevice = continues && this.#burstDevice !== null
      ? this.#burstDevice
      : looksLikeMouseWheel(input)
      ? "mouse"
      : "touchpad";
    this.#burstDevice = device;
    this.#lastTime = typeof time === "number" && Number.isFinite(time)
      ? time
      : Number.NEGATIVE_INFINITY;
    return device;
  }
}
