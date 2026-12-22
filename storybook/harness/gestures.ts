/// <reference lib="dom" />
/**
 * @module
 * Real gestures on the scene's canvas for play functions: pointer events dispatched on the
 * canvas element exactly as a mouse sends them (pointer 1, the button that changed and the
 * buttons held), wheel events with or without Ctrl, and keys. Every point is in canvas pixels
 * from the canvas's top left corner, as the harness reports block positions. Later stories
 * (marquee, resize, snapping, the keyboard) build on these.
 */
import type { Camera, Point } from "@notorious/canvas";
import { ArgumentOutOfRangeError, TimeoutError } from "@notorious/validation/errors";

/**
 * A mouse button as pointer events number it: main, middle (the wheel) or secondary.
 */
export type PointerButton = 0 | 1 | 2;

/**
 * The most moves a drag is split into, so a hostile step count cannot flood the page.
 */
export const MAX_DRAG_STEPS = 200;

/**
 * The longest a drag may pause between two moves when it is paced by the clock, in milliseconds:
 * under the 50 ms a pan held still must wait to lose its throw (pan inertia, #1728).
 */
export const MAX_PACE_MS = 40;

/**
 * How long a drag waits after a move: null for the next frame, which is how a person's hand and
 * most plays move, or a number of milliseconds on the clock. A drag paced by `paceMs` waits that
 * long (kept between 1 and MAX_PACE_MS) after each move but the last, and not at all after the
 * last, so its release comes in the same task as its last move. A pace that is not finite is the
 * frame. A throw read from moves a slow frame apart, or released after a slow frame, is not a
 * throw (#3702), so a play that needs one paces its drag by the clock.
 */
export function pauseAfterMove(paceMs: number | undefined, last: boolean): number | null {
  if (paceMs === undefined || !Number.isFinite(paceMs)) return null;
  return last ? 0 : Math.min(MAX_PACE_MS, Math.max(1, Math.round(paceMs)));
}

/**
 * The `buttons` bit mask for a button held down: main is 1, secondary 2 and middle 4; any
 * other number holds nothing.
 */
export function buttonsFor(button: number): number {
  if (button === 0) return 1;
  if (button === 1) return 4;
  if (button === 2) return 2;
  return 0;
}

/**
 * The points a drag passes through after its start, ending at `to`: `steps` evenly spaced
 * points, kept between 1 and MAX_DRAG_STEPS. Points that are not finite give no path.
 */
export function pathBetween(from: Point, to: Point, steps: number): Point[] {
  const finite = [from.x, from.y, to.x, to.y].every((value) => Number.isFinite(value));
  if (!finite) return [];
  const count = Number.isFinite(steps)
    ? Math.min(MAX_DRAG_STEPS, Math.max(1, Math.round(steps)))
    : 1;
  const path: Point[] = [];
  for (let step = 1; step <= count; step++) {
    const share = step / count;
    path.push({
      x: from.x + (to.x - from.x) * share,
      y: from.y + (to.y - from.y) * share,
    });
  }
  return path;
}

/**
 * Whether every coordinate of the points is a finite number.
 */
function finitePoints(...points: readonly Point[]): boolean {
  return points.every((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y));
}

/**
 * Refuses a gesture aimed at a point that is not on the canvas plane: a pointer event would
 * read `NaN` as 0 and press the canvas's top left corner instead.
 */
function requireFinitePoints(
  gesture: string,
  ...points: readonly Point[]
): void {
  if (!finitePoints(...points)) {
    throw new ArgumentOutOfRangeError({
      message: `a ${gesture} needs finite points on the canvas`,
    });
  }
}

/**
 * The client coordinates of a canvas point.
 */
export function clientPoint(
  canvas: Element,
  point: Point,
): { clientX: number; clientY: number } {
  const box = canvas.getBoundingClientRect();
  return { clientX: box.left + point.x, clientY: box.top + point.y };
}

/**
 * Waits for `count` animation frames, so the scene has drawn what the gesture did.
 */
export async function animationFrames(count = 1): Promise<void> {
  const frames = Number.isFinite(count) ? Math.min(600, Math.max(0, Math.round(count))) : 0;
  for (let frame = 0; frame < frames; frame++) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

/**
 * Dispatches one pointer event from the mouse (pointer 1) on the canvas.
 */
function dispatchPointer(
  canvas: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  point: Point,
  fields: {
    button: number;
    buttons: number;
    shiftKey: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
  },
): void {
  canvas.dispatchEvent(
    new PointerEvent(type, {
      ...clientPoint(canvas, point),
      ...fields,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * How a drag is made.
 */
export interface DragOptions {
  /**
   * The button held: main (the default), middle or secondary.
   */
  readonly button?: PointerButton;
  /**
   * How many moves the drag is split into; 8 by default.
   */
  readonly steps?: number;
  /**
   * Whether Shift is held.
   */
  readonly shiftKey?: boolean;
  /**
   * Whether Ctrl is held once the button is down, which turns snapping off so the blocks move
   * exactly with the pointer. It is not held for the press, where it would add to the
   * selection.
   */
  readonly ctrlKey?: boolean;
  /**
   * Whether Alt is held from the press, which drags out copies (#192): for every step, or for
   * the steps the function says, and at the release as at the last step.
   */
  readonly altKey?: boolean | ((step: number) => boolean);
  /**
   * Called after each move has been drawn, with the button still down, so a play can check what
   * the board shows mid-drag.
   */
  readonly onStep?: (step: number) => void | Promise<void>;
  /**
   * How long to hold the button still after the press before moving, in milliseconds: a long
   * press (#162). None when left out.
   */
  readonly holdMs?: number;
  /**
   * How long to hold the pointer still after the last move and before the release, in
   * milliseconds, as a person stops before they let go. A pan let go while it moves carries the
   * board on (pan inertia, #1728), so a play that checks where a pan left the camera rests first;
   * the throw waits for a 50 ms hold to go. None when left out.
   */
  readonly restMs?: number;
  /**
   * Moves by the clock instead of by the frame: this many milliseconds between moves, and the
   * release in the same task as the last move (`pauseAfterMove`). A throw is read from the moves'
   * times, which frames a software renderer draws slowly stretch past what a throw allows (#3702).
   * None when left out, so the drag moves a frame at a time.
   */
  readonly paceMs?: number;
}

/**
 * Presses a button at `from`, moves to `to` in steps, one frame apart, and releases it there.
 */
export async function dragOnCanvas(
  canvas: Element,
  from: Point,
  to: Point,
  options: DragOptions = {},
): Promise<void> {
  requireFinitePoints("drag", from, to);
  // Press, move one frame at a time with Alt as asked for each step, then release.
  const button = options.button ?? 0;
  const shiftKey = options.shiftKey === true;
  const ctrlKey = options.ctrlKey === true;
  const alt = options.altKey;
  const altAt = (step: number) => typeof alt === "function" ? alt(step) : alt === true;
  const held = { button: -1, buttons: buttonsFor(button), shiftKey, ctrlKey };
  dispatchPointer(canvas, "pointerdown", from, {
    button,
    buttons: held.buttons,
    shiftKey,
    altKey: altAt(0),
  });
  if (options.holdMs !== undefined && options.holdMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, options.holdMs));
  }
  const path = pathBetween(from, to, options.steps ?? 8);
  for (const [step, point] of path.entries()) {
    dispatchPointer(canvas, "pointermove", point, {
      ...held,
      altKey: altAt(step),
    });
    const pause = pauseAfterMove(options.paceMs, step === path.length - 1);
    if (pause === null) await animationFrames(1);
    else if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    await options.onStep?.(step);
  }
  if (options.restMs !== undefined && options.restMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, options.restMs));
  }
  dispatchPointer(canvas, "pointerup", to, {
    button,
    buttons: 0,
    shiftKey,
    ctrlKey,
    altKey: altAt(path.length - 1),
  });
  await animationFrames(2);
}

/**
 * Presses the main button at the first point of `path`, moves through the rest one frame apart
 * and releases at the last: a line drawn by hand, as a pen stroke is. A path of fewer than two
 * points, or with a point that is not finite, is refused.
 */
export async function dragAlongCanvas(
  canvas: Element,
  path: readonly Point[],
): Promise<void> {
  const [first, ...rest] = path;
  const last = rest.at(-1);
  if (first === undefined || last === undefined) {
    throw new ArgumentOutOfRangeError({ message: "a drag along a path needs at least two points" });
  }
  requireFinitePoints("drag", ...path);
  dispatchPointer(canvas, "pointerdown", first, {
    button: 0,
    buttons: buttonsFor(0),
    shiftKey: false,
  });
  const held = { button: -1, buttons: buttonsFor(0), shiftKey: false };
  for (const point of rest) {
    dispatchPointer(canvas, "pointermove", point, held);
    await animationFrames(1);
  }
  dispatchPointer(canvas, "pointerup", last, {
    button: 0,
    buttons: 0,
    shiftKey: false,
  });
  await animationFrames(2);
}

/**
 * Clicks the main button at a point, without moving between press and release.
 */
export async function clickOnCanvas(
  canvas: Element,
  at: Point,
  options: { readonly shiftKey?: boolean; readonly ctrlKey?: boolean } = {},
): Promise<void> {
  requireFinitePoints("click", at);
  const shiftKey = options.shiftKey === true;
  const ctrlKey = options.ctrlKey === true;
  dispatchPointer(canvas, "pointerdown", at, {
    button: 0,
    buttons: 1,
    shiftKey,
    ctrlKey,
  });
  dispatchPointer(canvas, "pointerup", at, {
    button: 0,
    buttons: 0,
    shiftKey,
    ctrlKey,
  });
  await animationFrames(2);
}

/**
 * How a wheel turn is made.
 */
export interface WheelOptions {
  /**
   * Whether Ctrl is held, which zooms instead of panning.
   */
  readonly ctrlKey?: boolean;
  /**
   * The sideways scroll, in pixels.
   */
  readonly deltaX?: number;
  /**
   * How many wheel events to send, one frame apart; 1 by default.
   */
  readonly repeat?: number;
}

/**
 * The most wheel events one turn sends.
 */
export const MAX_WHEEL_REPEAT = 100;

/**
 * How many wheel events a turn sends: a whole number from 1 to MAX_WHEEL_REPEAT, 1 when the
 * count asked for is missing or not finite.
 */
export function wheelRepeat(repeat: number | undefined): number {
  if (repeat === undefined || !Number.isFinite(repeat)) return 1;
  return Math.min(MAX_WHEEL_REPEAT, Math.max(1, Math.round(repeat)));
}

/**
 * Turns the wheel at a point: `deltaY` pixels per event, as a mouse wheel's notch sends
 * (negative is away from the person, which zooms in with Ctrl).
 */
export async function wheelOnCanvas(
  canvas: Element,
  at: Point,
  deltaY: number,
  options: WheelOptions = {},
): Promise<void> {
  requireFinitePoints("wheel turn", at);
  const deltaX = options.deltaX ?? 0;
  if (!Number.isFinite(deltaY) || !Number.isFinite(deltaX)) {
    throw new ArgumentOutOfRangeError({ message: "a wheel turn needs a finite distance" });
  }
  const repeat = wheelRepeat(options.repeat);
  for (let turn = 0; turn < repeat; turn++) {
    canvas.dispatchEvent(
      new WheelEvent("wheel", {
        ...clientPoint(canvas, at),
        deltaX,
        deltaY,
        deltaMode: 0,
        ctrlKey: options.ctrlKey === true,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
    await animationFrames(1);
  }
}

/**
 * Presses and releases a key on the window, as the board's shortcuts listen for it.
 */
export async function pressKey(
  key: string,
  modifiers: {
    readonly ctrlKey?: boolean;
    readonly shiftKey?: boolean;
    readonly altKey?: boolean;
    readonly repeat?: boolean;
  } = {},
): Promise<void> {
  const eventFields = {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...modifiers,
  };
  globalThis.dispatchEvent(new KeyboardEvent("keydown", eventFields));
  globalThis.dispatchEvent(new KeyboardEvent("keyup", eventFields));
  await animationFrames(2);
}

/**
 * Whether two cameras are the same.
 */
function sameCamera(one: Camera, other: Camera): boolean {
  return one.x === other.x && one.y === other.y && one.zoom === other.zoom;
}

/**
 * The longest wait for a steady camera, in milliseconds.
 */
export const MAX_STEADY_WAIT_MS = 60_000;

/**
 * The options of a wait for a steady camera, kept to their ranges: from 1 to 600 still frames
 * (6 by default), and a timeout from 0 to MAX_STEADY_WAIT_MS (3 seconds by default). A value
 * that is missing or not finite takes the default, so a wait can never run for ever.
 */
export function steadyOptions(
  options: { readonly frames?: number; readonly timeoutMs?: number },
): { frames: number; timeoutMs: number } {
  const frames = options.frames !== undefined && Number.isFinite(options.frames)
    ? Math.min(600, Math.max(1, Math.round(options.frames)))
    : 6;
  const timeoutMs = options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs)
    ? Math.min(MAX_STEADY_WAIT_MS, Math.max(0, options.timeoutMs))
    : 3_000;
  return { frames, timeoutMs };
}

/**
 * What a wait for a steady camera does next, `elapsed` milliseconds in, with the camera still
 * for the last `steady` frames: done once it has been still for `needed` frames; refused once
 * `limit` has passed with the camera moving on the last frame; otherwise it waits another frame.
 * A camera that has stopped when the limit passes is given the rest of its still frames, up to
 * MAX_STEADY_WAIT_MS, since on a loaded machine six frames can take longer than the limit while
 * nothing moves (#1403). A value that is not finite counts as a camera still moving.
 */
export function steadyWaitStep(
  elapsed: number,
  steady: number,
  needed: number,
  limit: number,
): "done" | "wait" | "moving" {
  if (Number.isFinite(steady) && steady >= needed) return "done";
  if (!Number.isFinite(elapsed) || elapsed > MAX_STEADY_WAIT_MS) return "moving";
  const still = Number.isFinite(steady) && steady > 0;
  return elapsed > limit && !still ? "moving" : "wait";
}

/**
 * Waits until the camera has not moved for `frames` frames (an eased zoom has settled) and
 * answers it; refuses with an error when the camera is still moving after `timeoutMs`
 * (steadyWaitStep), saying how many frames it saw.
 */
export async function waitForSteadyCamera(
  read: () => Camera,
  options: { readonly frames?: number; readonly timeoutMs?: number } = {},
): Promise<Camera> {
  const { frames: needed, timeoutMs: limit } = steadyOptions(options);
  const started = performance.now();
  let last = read();
  let steady = 0;
  let frames = 0;
  for (;;) {
    const step = steadyWaitStep(performance.now() - started, steady, needed, limit);
    if (step === "done") return last;
    if (step === "moving") {
      throw new TimeoutError({
        message: `the camera was still moving after ${limit} ms (${frames} frames drawn)`,
      });
    }
    await animationFrames(1);
    frames++;
    const now = read();
    steady = sameCamera(now, last) ? steady + 1 : 0;
    last = now;
  }
}

/**
 * Moves the pointer to a point with no button held, as a mouse hovering does, so the scene says
 * with the cursor what a press there would do.
 */
export async function hoverOnCanvas(
  canvas: Element,
  at: Point,
  options: { readonly altKey?: boolean } = {},
): Promise<void> {
  requireFinitePoints("hover", at);
  dispatchPointer(canvas, "pointermove", at, {
    button: -1,
    buttons: 0,
    shiftKey: false,
    altKey: options.altKey === true,
  });
  await animationFrames(1);
}

/**
 * Double clicks the main button at a point: two clicks, then the `dblclick` the browser sends.
 */
export async function doubleClickOnCanvas(
  canvas: Element,
  at: Point,
): Promise<void> {
  requireFinitePoints("double click", at);
  // Two full press and release pairs come first, as a real mouse sends them.
  for (let click = 0; click < 2; click++) {
    dispatchPointer(canvas, "pointerdown", at, {
      button: 0,
      buttons: 1,
      shiftKey: false,
    });
    dispatchPointer(canvas, "pointerup", at, {
      button: 0,
      buttons: 0,
      shiftKey: false,
    });
  }
  canvas.dispatchEvent(
    new MouseEvent("dblclick", {
      ...clientPoint(canvas, at),
      button: 0,
      detail: 2,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
  await animationFrames(2);
}

/**
 * One pointer event from the mouse at a canvas point: a press of `button`, a move with it held,
 * or its release. For plays that check the board between the parts of a gesture.
 */
export function pointerStep(
  canvas: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  at: Point,
  button: PointerButton = 0,
): void {
  requireFinitePoints("pointer step", at);
  const fields = type === "pointerdown"
    ? { button, buttons: buttonsFor(button), shiftKey: false }
    : type === "pointermove"
    ? { button: -1, buttons: buttonsFor(button), shiftKey: false }
    : { button, buttons: 0, shiftKey: false };
  dispatchPointer(canvas, type, at, fields);
}

/**
 * What one pointer event of `sendPointer` carries beyond its type and point.
 */
export interface PointerFields {
  /**
   * The button that changed: main (the default) on a press or release, none (-1) on a move.
   */
  readonly button?: number;
  /**
   * The buttons held after the event; the main button's for a press or a move by default, none
   * for a release.
   */
  readonly buttons?: number;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  /**
   * The pointer's id: 1, the mouse, by default; another number is a second pointer.
   */
  readonly pointerId?: number;
}

/**
 * Dispatches one pointer event of the mouse at a canvas point with the modifiers and the pointer
 * id given, for plays that hold Ctrl through a drag, send a second pointer or end a gesture with
 * `pointercancel` or a lost capture.
 */
export function sendPointer(
  canvas: Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel" | "lostpointercapture",
  at: Point,
  fields: PointerFields = {},
): void {
  requireFinitePoints("pointer event", at);
  const ending = type === "pointerup" || type === "pointercancel" || type === "lostpointercapture";
  const pointerId = fields.pointerId ?? 1;
  canvas.dispatchEvent(
    new PointerEvent(type, {
      ...clientPoint(canvas, at),
      button: fields.button ?? (type === "pointermove" ? -1 : 0),
      buttons: fields.buttons ?? (ending ? 0 : 1),
      shiftKey: fields.shiftKey === true,
      ctrlKey: fields.ctrlKey === true,
      altKey: fields.altKey === true,
      pointerId,
      pointerType: "mouse",
      isPrimary: pointerId === 1,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * A right click at a canvas point, as Windows sends it: the press, the release, then the
 * `contextmenu` the browser sends, which the board opens its menu on.
 */
export async function rightClickOnCanvas(
  canvas: Element,
  at: Point,
): Promise<void> {
  pointerStep(canvas, "pointerdown", at, 2);
  pointerStep(canvas, "pointerup", at, 2);
  canvas.dispatchEvent(
    new MouseEvent("contextmenu", {
      ...clientPoint(canvas, at),
      button: 2,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
  await animationFrames(2);
}
