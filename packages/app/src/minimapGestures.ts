/**
 * @module
 * Moving the view from the minimap (#146), as the reference whiteboard's map does: a click outside
 * the view's ring glides the view there (`app.view.center_on`), a press on the ring drags the view
 * live, a press outside it and a drag first jumps the ring under the pointer and then drags, and
 * the wheel zooms about the board point under the pointer with the canvas wheel's own steps.
 * Escape, a lost pointer capture, a canceled pointer and the window losing focus put the camera
 * back where the press found it. With the map focused, the arrows move the view a tenth of itself
 * (Shift: half), plus and minus zoom and Enter fits the board, each a registered view command.
 */
import { containsPoint } from "@notorious/common";
import {
  boardToScreen,
  type Camera,
  centeredCamera,
  mapToBoard,
  type MinimapLayout,
  type Point,
  type Rect,
  WheelClassifier,
  type WheelInput,
  zoomAt,
} from "@notorious/canvas";
import { ignoreExpected } from "@notorious/validation/errors";
import type { PageCall } from "./toolSlots.ts";

/**
 * How far, in CSS pixels, a press outside the ring moves before it is a drag rather than a click.
 */
export const DRAG_THRESHOLD = 3;

/**
 * How far an arrow key moves the view, as a share of it, and with Shift.
 */
export const MAP_ARROW = Object.freeze({ step: 0.1, large: 0.5 });

/**
 * What the minimap moves the view with: the board's controller, or the harness's scene.
 */
export interface MinimapControl {
  /**
   * Shows a camera at once (a drag, or putting the camera back).
   */
  setCamera(camera: Camera): void;
  /**
   * Zooms by `factor` about a board point, eased when `smooth`.
   */
  zoomAround(point: Point, factor: number, smooth: boolean): void;
}

/**
 * The part of a scene `zoomSceneAround` uses.
 */
export interface ZoomableScene {
  readonly camera: Camera;
  setCamera(camera: Camera): void;
  zoomSmoothly(screen: Point, factor: number): void;
}

/**
 * Zooms a scene by `factor` about a board point, wherever it is on screen: eased for a mouse
 * notch, at once for a pinch. A factor that is not a positive number zooms nothing.
 */
export function zoomSceneAround(
  scene: ZoomableScene,
  point: Point,
  factor: number,
  smooth: boolean,
): void {
  if (!Number.isFinite(factor) || factor <= 0 || !Number.isFinite(point.x)) return;
  if (!Number.isFinite(point.y)) return;
  const screen = boardToScreen(scene.camera, point);
  if (smooth) scene.zoomSmoothly(screen, factor);
  else scene.setCamera(zoomAt(scene.camera, screen, factor));
}

/**
 * The camera a drag on the map shows: the camera at the press, moved by how far the pointer went
 * on the map, divided by the map's scale at the press. A scale that is not a positive number
 * leaves the camera where it was.
 */
export function draggedCamera(start: Camera, scale: number, from: Point, to: Point): Camera {
  if (!Number.isFinite(scale) || scale <= 0) return start;
  const dx = (to.x - from.x) / scale, dy = (to.y - from.y) / scale;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return start;
  return { x: start.x + dx, y: start.y + dy, zoom: start.zoom };
}

/**
 * Whether the pointer has gone far enough from the press to be a drag.
 */
export function movedEnough(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > DRAG_THRESHOLD;
}

/**
 * How much of the board's blocks the view shows, in whole percent, or null for an empty board.
 */
export function visibleShare(view: Rect | null, extent: Rect | null): number | null {
  if (extent === null) return null;
  const area = Math.max(1, extent.w) * Math.max(1, extent.h);
  if (view === null || !Number.isFinite(area)) return 0;
  const w = Math.min(view.x + view.w, extent.x + Math.max(1, extent.w)) -
    Math.max(view.x, extent.x);
  const h = Math.min(view.y + view.h, extent.y + Math.max(1, extent.h)) -
    Math.max(view.y, extent.y);
  if (!(w > 0) || !(h > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((w * h * 100) / area)));
}

/**
 * The map's name for a reader: what it is and how much of the board is in view.
 */
export function overviewLabel(share: number | null): string {
  if (share === null) return "Board overview, empty board";
  return `Board overview, showing ${share}% of the board`;
}

/**
 * The view command a key runs on the focused map, or null for a key it leaves alone.
 */
export function minimapKeyCall(key: string, shift: boolean): PageCall | null {
  // The arrows pan by a share of the view; the rest zoom or fit, as their keys on the board do.
  const step = shift ? MAP_ARROW.large : MAP_ARROW.step;
  const pan = (x: number, y: number): PageCall => ({
    command: "app.view.pan",
    input: { x, y, unit: "viewport" },
  });
  switch (key) {
    case "ArrowLeft":
      return pan(-step, 0);
    case "ArrowRight":
      return pan(step, 0);
    case "ArrowUp":
      return pan(0, -step);
    case "ArrowDown":
      return pan(0, step);
    case "+":
    case "=":
      return { command: "app.view.zoom_in", input: {} };
    case "-":
    case "_":
      return { command: "app.view.zoom_out", input: {} };
    case "Enter":
      return { command: "app.view.fit", input: {} };
    default:
      return null;
  }
}

/**
 * Where a click on the map centers the view (#152): the middle of the collaborator's view it
 * landed on, else the board point under it; null when neither is a finite point.
 */
export function clickTarget(peer: Rect | null, board: Point | null): Point | null {
  if (peer !== null) {
    const middle = { x: peer.x + peer.w / 2, y: peer.y + peer.h / 2 };
    if (Number.isFinite(middle.x) && Number.isFinite(middle.y)) return middle;
  }
  return board !== null && Number.isFinite(board.x) && Number.isFinite(board.y) ? board : null;
}

/**
 * What the map needs to read for a gesture: its layout and the view's ring now, and the view on
 * the board.
 */
export interface MapState {
  layout(): MinimapLayout | null;
  ring(): Rect | null;
  camera(): Camera | null;
  /**
   * The board's screen size, which a click centers the view in.
   */
  screen(): { readonly width: number; readonly height: number };
  /**
   * The collaborator's view under a map point, on the board, which a click there centers on
   * (#152); null when there is none, and absent on a map that shows no views.
   */
  peerViewAt?(point: Point): Rect | null;
}

/**
 * A gesture under way: the camera when it began, the map's scale then, and where the pointer
 * was; `press` is a press outside the ring that has not moved enough to drag yet.
 */
interface Gesture {
  readonly pointer: number;
  readonly restore: Camera;
  readonly scale: number;
  press: Point | null;
  start: Camera;
  from: Point;
}

/**
 * The map's pointer, wheel and keys: attach it to the map's element and detach it when the map
 * goes.
 */
export class MinimapPointer {
  readonly #element: HTMLElement;
  readonly #state: MapState;
  readonly #control: MinimapControl;
  readonly #run: (call: PageCall) => void;
  readonly #wheel = new WheelClassifier("auto");
  #gesture: Gesture | null = null;
  #cursor = "";
  readonly #listeners: [EventTarget, string, EventListener, AddEventListenerOptions | undefined][] =
    [];

  constructor(
    element: HTMLElement,
    state: MapState,
    control: MinimapControl,
    run: (call: PageCall) => void,
  ) {
    this.#element = element;
    this.#state = state;
    this.#control = control;
    this.#run = run;
    this.#listen(element, "pointerdown", (event) => this.#down(event));
    this.#listen(element, "pointermove", (event) => this.#move(event));
    this.#listen(element, "pointerup", (event) => this.#up(event));
    this.#listen(element, "pointercancel", () => this.cancel());
    this.#listen(element, "lostpointercapture", () => this.cancel());
    this.#listen(element, "wheel", (event) => this.#zoom(event), { passive: false });
    this.#listen(element, "keydown", (event) => this.#key(event));
    this.#listen(globalThis, "keydown", (event) => this.#escape(event), { capture: true });
    this.#listen(globalThis, "blur", () => this.cancel());
  }

  /**
   * Whether a press or a drag is under way.
   */
  get busy(): boolean {
    return this.#gesture !== null;
  }

  /**
   * Stops listening.
   */
  detach(): void {
    for (const [target, type, listener, options] of this.#listeners) {
      target.removeEventListener(type, listener, options);
    }
    this.#listeners.length = 0;
    this.#gesture = null;
  }

  /**
   * Stops a gesture under way and puts the camera back where the press found it.
   */
  cancel(): void {
    const gesture = this.#gesture;
    if (gesture === null) return;
    this.#gesture = null;
    this.#control.setCamera(gesture.restore);
    this.#setCursor("pointer");
  }

  #listen(
    target: EventTarget,
    type: string,
    handle: (event: Event) => void,
    options?: AddEventListenerOptions,
  ): void {
    const listener: EventListener = (event) => handle(event);
    target.addEventListener(type, listener, options);
    this.#listeners.push([target, type, listener, options]);
  }

  /**
   * A point on the map from a pointer event, in CSS pixels from its top left corner: from the
   * map's canvas, inside the glass frame's inset, where the ring and the views are drawn.
   */
  #point(event: Event): Point | null {
    if (!(event instanceof MouseEvent)) return null;
    const area = this.#element.querySelector("canvas") ?? this.#element;
    const box = area.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  #down(event: Event): void {
    if (!(event instanceof PointerEvent) || event.button !== 0 || this.#gesture !== null) return;
    const point = this.#point(event);
    const layout = this.#state.layout();
    const camera = this.#state.camera();
    if (point === null || layout === null || camera === null) return;
    event.preventDefault();
    const ring = this.#state.ring();
    const onRing = ring !== null && containsPoint(ring, point);
    this.#gesture = {
      pointer: event.pointerId,
      restore: camera,
      scale: layout.scale,
      press: onRing ? null : point,
      start: camera,
      from: point,
    };
    capture(this.#element, event.pointerId, true);
    this.#setCursor(onRing ? "grabbing" : "pointer");
  }

  #move(event: Event): void {
    const point = this.#point(event);
    if (point === null) return;
    const gesture = this.#gesture;
    if (gesture === null) {
      const ring = this.#state.ring();
      this.#setCursor(ring !== null && containsPoint(ring, point) ? "grab" : "pointer");
      return;
    }
    if (gesture.press !== null) {
      if (!movedEnough(gesture.press, point)) return;
      // A press outside the ring that moves: the view jumps under the pointer, then follows.
      const jumped = this.#centered(gesture.press);
      if (jumped === null) return;
      this.#control.setCamera(jumped);
      gesture.start = jumped;
      gesture.from = gesture.press;
      gesture.press = null;
      this.#setCursor("grabbing");
    }
    this.#control.setCamera(draggedCamera(gesture.start, gesture.scale, gesture.from, point));
  }

  #up(event: Event): void {
    const gesture = this.#gesture;
    if (gesture === null || !(event instanceof PointerEvent)) return;
    if (event.pointerId !== gesture.pointer) return;
    this.#gesture = null;
    capture(this.#element, event.pointerId, false);
    this.#setCursor("pointer");
    if (gesture.press === null) return;
    // A click outside the ring glides the view there, as the command agents use; on a
    // collaborator's view, to the middle of what they see (#152).
    const peer = this.#state.peerViewAt?.(gesture.press) ?? null;
    const point = clickTarget(peer, this.#boardPoint(gesture.press));
    if (point !== null) this.#run({ command: "app.view.center_on", input: point });
  }

  #zoom(event: Event): void {
    if (!(event instanceof WheelEvent)) return;
    event.preventDefault();
    event.stopPropagation();
    const point = this.#point(event);
    const board = point === null ? null : this.#boardPoint(point);
    if (board === null) return;
    const input: WheelInput = {
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      deltaMode: event.deltaMode,
      // Every wheel over the map zooms, as Ctrl with the wheel does over the board.
      ctrlKey: true,
      metaKey: event.metaKey,
      shiftKey: false,
      time: event.timeStamp,
    };
    const intent = this.#wheel.classify(input);
    if (intent.kind === "zoom") this.#control.zoomAround(board, intent.factor, intent.smooth);
  }

  #key(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.ctrlKey || event.altKey || event.metaKey) return;
    const call = minimapKeyCall(event.key, event.shiftKey);
    if (call === null) return;
    event.preventDefault();
    event.stopPropagation();
    this.#run(call);
  }

  #escape(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== "Escape" || this.#gesture === null) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.cancel();
  }

  /**
   * The board point under a map point, or null when it is not a finite point.
   */
  #boardPoint(point: Point): Point | null {
    const layout = this.#state.layout();
    if (layout === null) return null;
    const board = mapToBoard(layout, point);
    return Number.isFinite(board.x) && Number.isFinite(board.y) ? board : null;
  }

  /**
   * The camera with the board point under a map point in the middle of the screen.
   */
  #centered(point: Point): Camera | null {
    const board = this.#boardPoint(point);
    const camera = this.#state.camera();
    if (board === null || camera === null) return null;
    return centeredCamera(camera, this.#state.screen(), board);
  }

  #setCursor(cursor: string): void {
    if (cursor === this.#cursor) return;
    this.#cursor = cursor;
    this.#element.style.cursor = cursor;
  }
}

/**
 * Captures the pointer, or lets it go. A pointer the browser does not know as active (a
 * synthetic event) cannot be captured; the gesture then works without it.
 */
function capture(element: HTMLElement, pointer: number, take: boolean): void {
  try {
    if (take) element.setPointerCapture(pointer);
    else if (element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer);
  } catch (error) {
    // An inactive pointer throws a DOMException: nothing to capture or let go.
    ignoreExpected(error, DOMException);
  }
}
