/**
 * @module
 * Feeds the browser's events to the gestures: the pointer, the wheel and double clicks on the
 * board's canvas, and Space, the modifier keys and the window losing focus from the page. It
 * keeps the pointer captured during a press, so a drag that leaves the board keeps going, and
 * stops the gesture honestly when the browser takes the pointer away. A mouse's buttons share
 * one pointer: only the release of the button that started a gesture ends it, so another
 * button pressed mid-gesture, as a press of its own or as a chorded move, changes nothing. An edit drawn over the
 * canvas hands its wheel and middle button drags to the same gestures, so the board moves the
 * same under it.
 */
import type { Point } from "./camera.ts";
import {
  LONG_PRESS_MS,
  type Modifiers,
  type PointerKind,
  pointerKindOf,
  type SceneInput,
  TOUCH_DRAG_THRESHOLD,
} from "./sceneInput.ts";
import { heldKeyName } from "./heldNudge.ts";
import { gestureZoomFactor, type WheelInput } from "./wheel.ts";

/**
 * The modifier keys of a mouse or keyboard event. Ctrl and Command are one key for the board.
 */
export function modifiersOf(
  event: {
    shiftKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    getModifierState?: (key: string) => boolean;
  },
): Modifiers {
  // AltGr types a character on many layouts; Windows sends it as Ctrl and Alt, and the event
  // names it. Held, it is neither Alt (which copies in a drag) nor Ctrl (which stops snapping).
  const altGraph = typeof event.getModifierState === "function" &&
    event.getModifierState("AltGraph") === true;
  return {
    shift: event.shiftKey,
    alt: event.altKey && !altGraph,
    command: (event.ctrlKey || event.metaKey) && !altGraph,
  };
}

/**
 * Whether a key event belongs to something the person types or presses in, rather than to the
 * board: a field, an editor or a button, which Space must still press.
 */
export function typingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target.tagName);
}

/**
 * The part of an element the listeners use: its typed events. A page element is one, and so is
 * any EventTarget, which is how a host without the page (a test, a worker) stands one in.
 */
export interface ListenedElement {
  addEventListener<Name extends keyof HTMLElementEventMap>(
    name: Name,
    listener: (event: HTMLElementEventMap[Name]) => void,
    options?: AddEventListenerOptions,
  ): void;
}

/**
 * The part of the board's canvas the listeners use: its events, where it sits on the page,
 * and taking and letting go of a pointer.
 */
export interface ListenedCanvas extends ListenedElement {
  addEventListener<Name extends keyof HTMLElementEventMap>(
    name: Name,
    listener: (event: HTMLElementEventMap[Name]) => void,
    options?: AddEventListenerOptions,
  ): void;
  /**
   * Any named event, for Safari's `gesture*` events, which are not in the DOM's event map.
   */
  addEventListener(
    name: string,
    listener: (event: Event) => void,
    options?: AddEventListenerOptions,
  ): void;
  getBoundingClientRect(): { readonly left: number; readonly top: number };
  setPointerCapture(pointerId: number): void;
  hasPointerCapture(pointerId: number): boolean;
  releasePointerCapture(pointerId: number): void;
}

/**
 * The part of the gesture engine the listeners call.
 */
export type ListenedInput = Pick<
  SceneInput,
  | "blurred"
  | "busy"
  | "cancel"
  | "contextMenu"
  | "doubleClick"
  | "down"
  | "endPinch"
  | "leave"
  | "inking"
  | "inkSamples"
  | "move"
  | "pinch"
  | "releaseKey"
  | "setEraserEnd"
  | "setModifiers"
  | "setPressure"
  | "setSpace"
  | "up"
  | "wheel"
  | "zoomBy"
>;

/**
 * Reads a mouse event's point on the canvas. A pointer move reuses where the canvas sat at the
 * last other event, because asking the page for it forces a layout of everything changed since
 * the last frame and costs milliseconds on a large board (#3212); every other event, a resize and
 * a scroll of the page read it again, and a press always does, so a canvas that moved between
 * gestures is found before the next one starts.
 */
export function placedAt(
  canvas: Pick<ListenedCanvas, "getBoundingClientRect">,
  signal: AbortSignal,
): (event: MouseEvent) => Point {
  let kept: { readonly left: number; readonly top: number } | null = null;
  const forget = (): void => {
    kept = null;
  };
  const page = globalThis;
  if (typeof page.addEventListener === "function") {
    page.addEventListener("resize", forget, { signal });
    page.addEventListener("scroll", forget, { signal, capture: true });
    // A side panel or a docked inspector that opens, closes or resizes moves the canvas through
    // a layout transition, which ends with one of these.
    page.addEventListener("transitionend", forget, { signal, capture: true });
    page.addEventListener("animationend", forget, { signal, capture: true });
  }
  // The canvas changing size is a layout change around it: a panel opened beside it.
  if (
    typeof ResizeObserver === "function" && typeof Element === "function" &&
    canvas instanceof Element
  ) {
    const watcher = new ResizeObserver(forget);
    watcher.observe(canvas);
    signal.addEventListener("abort", () => watcher.disconnect(), { once: true });
  }
  return (event) => {
    if (kept === null || event.type !== "pointermove") kept = canvas.getBoundingClientRect();
    return { x: event.clientX - kept.left, y: event.clientY - kept.top };
  };
}

/**
 * Listens to `canvas` and the page for as long as `signal` is not aborted.
 */
export function listenToBoard(
  canvas: ListenedCanvas,
  input: ListenedInput,
  signal: AbortSignal,
): void {
  const at = placedAt(canvas, signal);
  // The pointer that started the gesture under way, shared so a blur can let it go.
  const pointer: ActivePointer = { id: null, button: null };
  listenToPointer(canvas, input, at, pointer, signal);
  const pinch: MacPinch = { active: false, scale: 1 };
  listenToWheel(canvas, input, at, signal, pinch);
  listenToMacPinch(canvas, input, pinch, signal);
  listenToKeys(input, pointer, signal, pinch);
}

/**
 * The state of a macOS trackpad pinch (Safari, WKWebView): whether one runs and the last total
 * scale seen, since each `gesturechange` reports the scale since the pinch began.
 */
interface MacPinch {
  active: boolean;
  scale: number;
}

/**
 * The part of a Safari `GestureEvent` the listeners read.
 */
interface GestureLike extends Event {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

/**
 * Whether an event carries the position and scale of a Safari gesture.
 */
function isGestureEvent(event: Event): event is GestureLike {
  return typeof Reflect.get(event, "scale") === "number" &&
    typeof Reflect.get(event, "clientX") === "number" &&
    typeof Reflect.get(event, "clientY") === "number";
}

/**
 * Zooms about the pinch point on `gesturechange`, the way Safari and WKWebView on macOS send a
 * trackpad pinch (they send no Ctrl wheel for it). The page is kept from zooming itself, and
 * each step goes through the same clamped zoom as a Ctrl wheel. While the pinch runs a Ctrl
 * wheel is ignored by the wheel listener, so one pinch never zooms twice.
 */
function listenToMacPinch(
  canvas: ListenedCanvas,
  input: ListenedInput,
  pinch: MacPinch,
  signal: AbortSignal,
): void {
  const options = { signal };
  // Each handler runs only for an event that carries a scale and a point, and keeps the page
  // from zooming itself.
  const listen = (name: string, handle: (event: GestureLike) => void) =>
    canvas.addEventListener(name, (event: Event) => {
      if (!isGestureEvent(event)) return;
      event.preventDefault();
      handle(event);
    }, { ...options, passive: false });
  // A new pinch counts its scale from 1.
  listen("gesturestart", () => {
    pinch.active = true;
    pinch.scale = 1;
  });
  // Each change zooms by the step since the last one; a bad scale leaves the last one in place.
  listen("gesturechange", (event) => {
    if (!pinch.active) {
      pinch.active = true;
      pinch.scale = 1;
    }
    const factor = gestureZoomFactor(pinch.scale, event.scale);
    if (Number.isFinite(event.scale) && event.scale > 0) pinch.scale = event.scale;
    if (factor === 1) return;
    const box = canvas.getBoundingClientRect();
    input.zoomBy({ x: event.clientX - box.left, y: event.clientY - box.top }, factor);
  });
  // The pinch is over, so a Ctrl wheel zooms again.
  listen("gestureend", () => {
    pinch.active = false;
    pinch.scale = 1;
  });
}

/**
 * A wheel event as the gestures read it, with the legacy delta that tells a mouse notch from a
 * touchpad when the browser gives one.
 */
export function wheelInputOf(event: WheelEvent): WheelInput {
  return {
    deltaX: event.deltaX,
    deltaY: event.deltaY,
    deltaMode: event.deltaMode,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
    time: event.timeStamp,
    ...legacyWheelDelta(event),
  };
}

/**
 * Hands the wheel over `element` to the gestures at points of the canvas, kept from the page.
 */
function listenToWheel(
  element: ListenedElement,
  input: ListenedInput,
  at: (event: MouseEvent) => Point,
  signal: AbortSignal,
  pinch?: MacPinch,
): void {
  element.addEventListener("wheel", (event) => {
    event.preventDefault();
    // A Ctrl wheel during a macOS pinch is the same pinch again: zoom once.
    if (pinch?.active === true && (event.ctrlKey || event.metaKey)) return;
    input.wheel(at(event), wheelInputOf(event));
  }, { passive: false, signal });
}

/**
 * Lets an element drawn over the canvas (an edit, which takes the pointer) move the board as
 * the canvas does: the wheel and a pinch pan and zoom, read exactly as over the canvas, and a
 * drag with the middle button pans. The middle press is kept from the browser's own scrolling
 * and from moving the keyboard off the edit, and the canvas takes the pointer until the
 * button comes up, so the drag goes on through the canvas's own listeners.
 */
export function listenToSurfaceElement(
  element: ListenedElement,
  canvas: ListenedCanvas,
  input: ListenedInput,
  signal: AbortSignal,
): void {
  const at = (event: MouseEvent): Point => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  listenToWheel(element, input, at, signal);
  element.addEventListener("pointerdown", (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    if (input.busy) return;
    canvas.setPointerCapture(event.pointerId);
    input.down(at(event), 1, modifiersOf(event));
  }, { signal });
}

/**
 * The legacy `wheelDeltaY` of Chromium and Safari, which tells a mouse notch from a touchpad.
 */
function legacyWheelDelta(event: WheelEvent): { wheelDeltaY?: number } {
  const value: unknown = Reflect.get(event, "wheelDeltaY");
  return typeof value === "number" && Number.isFinite(value) ? { wheelDeltaY: value } : {};
}

/**
 * The pointer a gesture belongs to; events from any other pointer are ignored meanwhile. A
 * mouse's buttons all share its one pointer, so the button that pressed is kept too: only its
 * release ends the gesture (#470).
 */
interface ActivePointer {
  id: number | null;
  button: number | null;
}

/**
 * The bit a button sets in a pointer event's `buttons`: main 1, secondary 2, middle 4, back 8
 * and forward 16. Any other number sets none.
 */
export function buttonBit(button: number): number {
  if (button === 1) return 4;
  if (button === 2) return 2;
  return button === 0 || button === 3 || button === 4 || button === 5 ? 2 ** button : 0;
}

/**
 * The bit a pen sets in `buttons` while its eraser end touches or its eraser button is held.
 */
const ERASER_BIT = 32;

/**
 * Whether a pointer event comes from a pen whose eraser is in use (#1101): the eraser end is
 * down, or the barrel's eraser button is held (`buttons` has bit 32, or the changed button is
 * 5). Never a mouse or a finger, whatever bits they set; a barrel button that reads as a right
 * click is not the eraser.
 */
export function usesEraser(event: PointerEvent): boolean {
  if (event.pointerType !== "pen") return false;
  // Six bits name the six buttons; anything else is no report of a button at all.
  const sane = Number.isInteger(event.buttons) && event.buttons >= 0 && event.buttons < 64;
  const held = sane && (event.buttons & ERASER_BIT) !== 0;
  return held || event.button === 5;
}

/**
 * The button an event changes as the gestures read it: a pen's eraser button 5 stands for the
 * main button of the eraser's own press, so its release matches its press.
 */
function buttonOf(event: PointerEvent): number {
  return event.pointerType === "pen" && event.button === 5 ? 0 : event.button;
}

/**
 * Whether `buttons`, a pointer event's held buttons, holds `button`.
 */
export function holdsButton(buttons: number, button: number): boolean {
  return Number.isInteger(buttons) && (buttons & buttonBit(button)) !== 0;
}

/**
 * Whether an event comes from another button of the mouse whose press started the gesture
 * under way, while that button is still held: such a press or release changes nothing.
 */
function otherButton(event: PointerEvent, pointer: ActivePointer): boolean {
  return pointer.button !== null && buttonOf(event) !== pointer.button &&
    holdsButton(event.buttons, pointer.button);
}

/**
 * The pointer left the board: the eraser end that hovered there is gone with it (#1101), unless a
 * gesture holds it, and others stop seeing the pointer.
 */
function leaveBoard(input: ListenedInput): void {
  if (!input.busy) input.setEraserEnd(false);
  input.leave();
}

function listenToPointer(
  canvas: ListenedCanvas,
  input: ListenedInput,
  at: (event: MouseEvent) => Point,
  pointer: ActivePointer,
  signal: AbortSignal,
): void {
  const options = { signal };
  const buttons = buttonListeners(canvas, input, at, pointer);
  const fingers: Fingers = {
    at: new Map(),
    pinch: null,
    spent: new Set(),
    press: null,
    tap: null,
    last: "mouse",
  };
  const touches = fingerListeners(canvas, input, at, pointer, fingers);
  canvas.addEventListener("pointerdown", (event) => {
    // The eraser end or button of a pen erases for this press only (#1101).
    if (!other(event, pointer)) input.setEraserEnd(usesEraser(event));
    if (!touches.down(event)) buttons.press(event);
  }, options);
  canvas.addEventListener("pointermove", (event) => {
    if (touches.move(event) || other(event, pointer)) return;
    if (!input.busy) input.setEraserEnd(usesEraser(event));
    // A gesture with no button down any more lost its release somewhere: stop it honestly.
    if (input.busy && event.buttons === 0) {
      pointer.id = null;
      pointer.button = null;
      input.cancel();
    } else if (event.button >= 0) {
      // Browsers send a button pressed or let go while another is held as a move.
      buttons.chord(event);
    }
    // A pen line takes every sample the browser coalesced into this move, not only the last.
    if (input.inking) inkSamplesOf(event, input, at);
    input.setPressure(event.pressure);
    input.move(at(event), modifiersOf(event), pointerKindOf(event.pointerType));
  }, options);
  canvas.addEventListener("pointerup", (event) => {
    if (touches.up(event)) return;
    // The press is read before the release, whose lost capture forgets it.
    const press = fingers.press;
    buttons.release(event);
    if (!other(event, pointer)) input.setEraserEnd(false);
    touches.tapped(event, press);
  }, options);
  // The browser took the pointer (a touch turned into a scroll, a system dialog): nothing the
  // gesture did is kept, rather than committing a drag the person never finished.
  const stop = (event: PointerEvent) => {
    if (touches.up(event)) return;
    fingers.press = null;
    if (other(event, pointer)) return;
    pointer.id = null;
    pointer.button = null;
    input.setEraserEnd(false);
    // After a release there is nothing left to stop; a capture lost mid-gesture stops it.
    if (input.busy) input.cancel();
  };
  canvas.addEventListener("pointercancel", stop, options);
  canvas.addEventListener("lostpointercapture", stop, options);
  canvas.addEventListener("pointerleave", () => leaveBoard(input), options);
  listenToClicks(canvas, input, at, fingers, options);
}

/**
 * The browser's own double click and menu event: taken from a mouse or a pen, never after a
 * finger, whose double tap is told from its taps (`tapped`) and whose long press opens the menu
 * through the gestures, on its release (#233).
 */
function listenToClicks(
  canvas: ListenedCanvas,
  input: ListenedInput,
  at: (event: MouseEvent) => Point,
  fingers: Fingers,
  options: AddEventListenerOptions,
): void {
  canvas.addEventListener("dblclick", (event) => {
    if (fingers.last !== "touch") input.doubleClick(at(event));
  }, options);
  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (fingers.last !== "touch") input.contextMenu(at(event));
  }, options);
}

/**
 * Hands the pen line the samples the browser coalesced into a move, all but the last, which the
 * move itself brings (#167). A browser without coalesced events hands over none.
 */
function inkSamplesOf(
  event: PointerEvent,
  input: Pick<ListenedInput, "inkSamples">,
  at: (event: MouseEvent) => Point,
): void {
  const coalesced = typeof event.getCoalescedEvents === "function"
    ? event.getCoalescedEvents().slice(0, -1)
    : [];
  if (coalesced.length === 0) return;
  input.inkSamples(coalesced.map(at), coalesced.map((sample) => sample.pressure));
}

/**
 * How soon after a tap, in milliseconds, a second tap makes a double tap.
 */
export const DOUBLE_TAP_MS = 300;

/**
 * How near the first tap, in screen pixels, a second tap must land to make a double tap.
 */
export const DOUBLE_TAP_REACH = 24;

/**
 * The fingers on the board (#233, ADR-0108): where each is, the two that pinch, the ones that
 * start nothing until they come off (a finger left down after a pinch, a third finger), the
 * one finger's press and last tap for telling a double tap, and the kind of the last pointer
 * pressed.
 */
interface Fingers {
  readonly at: Map<number, Point>;
  pinch: readonly [number, number] | null;
  readonly spent: Set<number>;
  press: { readonly id: number; readonly at: Point; readonly time: number } | null;
  tap: { readonly at: Point; readonly time: number } | null;
  last: PointerKind;
}

/**
 * The listeners for fingers: each answers true when it took the event, which the mouse's
 * listeners then leave alone. One finger is a pointer like a mouse's; a second one starts a
 * pinch, which ends the first finger's gesture with nothing committed.
 */
function fingerListeners(
  canvas: ListenedCanvas,
  input: ListenedInput,
  at: (event: MouseEvent) => Point,
  pointer: ActivePointer,
  fingers: Fingers,
): {
  down: (event: PointerEvent) => boolean;
  move: (event: PointerEvent) => boolean;
  up: (event: PointerEvent) => boolean;
  tapped: (event: PointerEvent, press: Fingers["press"]) => void;
} {
  const pinch = () => {
    const pair = fingers.pinch;
    const first = pair === null ? undefined : fingers.at.get(pair[0]);
    const second = pair === null ? undefined : fingers.at.get(pair[1]);
    if (first !== undefined && second !== undefined) input.pinch(first, second);
  };
  const down = (event: PointerEvent): boolean => {
    fingers.last = pointerKindOf(event.pointerType);
    if (fingers.last !== "touch") return false;
    const point = at(event);
    fingers.at.set(event.pointerId, point);
    // A third finger, or any finger while two pinch, starts nothing.
    if (fingers.pinch !== null) {
      fingers.spent.add(event.pointerId);
      return true;
    }
    const [first] = [...fingers.at.keys()].filter((id) => id !== event.pointerId);
    if (first === undefined) {
      fingers.press = { id: event.pointerId, at: point, time: event.timeStamp };
      return false;
    }
    // A second finger: the two pinch, and the first finger's gesture ends uncommitted.
    fingers.pinch = [first, event.pointerId];
    fingers.spent.delete(first);
    fingers.press = null;
    fingers.tap = null;
    pointer.id = null;
    pointer.button = null;
    capture(canvas, event.pointerId);
    pinch();
    return true;
  };
  const move = (event: PointerEvent): boolean => {
    const id = event.pointerId;
    if (!fingers.at.has(id)) return false;
    fingers.at.set(id, at(event));
    if (fingers.pinch?.includes(id) === true) {
      pinch();
      return true;
    }
    return fingers.spent.has(id);
  };
  const up = (event: PointerEvent): boolean => {
    const id = event.pointerId;
    if (!fingers.at.delete(id)) return false;
    const pair = fingers.pinch;
    if (pair !== null && pair.includes(id)) {
      // The finger left down starts nothing until it comes off too.
      const left = pair[0] === id ? pair[1] : pair[0];
      fingers.pinch = null;
      if (fingers.at.has(left)) fingers.spent.add(left);
      input.endPinch();
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      return true;
    }
    if (!fingers.spent.delete(id)) return false;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    return true;
  };
  // Two taps close in time and place are a double tap: the browser's own double click is not
  // sent for every touch screen, and is not waited for.
  const tapped = (event: PointerEvent, press: Fingers["press"]): void => {
    fingers.press = null;
    if (pointerKindOf(event.pointerType) !== "touch" || press?.id !== event.pointerId) return;
    const point = at(event);
    const still = Math.hypot(point.x - press.at.x, point.y - press.at.y) < TOUCH_DRAG_THRESHOLD;
    if (!still || event.timeStamp - press.time >= LONG_PRESS_MS) {
      fingers.tap = null;
      return;
    }
    const tap = fingers.tap;
    const double = tap !== null && event.timeStamp - tap.time <= DOUBLE_TAP_MS &&
      Math.hypot(point.x - tap.at.x, point.y - tap.at.y) <= DOUBLE_TAP_REACH;
    fingers.tap = double ? null : { at: point, time: event.timeStamp };
    if (double) input.doubleClick(point);
  };
  return { down, move, up, tapped };
}

/**
 * Whether an event comes from a pointer other than the one whose gesture is under way: a second
 * finger or pen, ignored while the first one's gesture goes on.
 */
function other(event: PointerEvent, pointer: ActivePointer): boolean {
  return pointer.id !== null && event.pointerId !== pointer.id;
}

/**
 * The listeners for a button going down or coming up: as a press or a release of its own, or as
 * a move with the button that changed while another is held (chorded buttons). Only the release
 * of the button that started a gesture ends it (#470).
 */
function buttonListeners(
  canvas: ListenedCanvas,
  input: ListenedInput,
  at: (event: MouseEvent) => Point,
  pointer: ActivePointer,
): {
  press: (event: PointerEvent) => void;
  chord: (event: PointerEvent) => void;
  release: (event: PointerEvent) => void;
} {
  const press = (event: PointerEvent) => {
    // The middle button would start the browser's own scrolling on Windows.
    if (event.button === 1) event.preventDefault();
    if (other(event, pointer)) return;
    if (pointer.id === event.pointerId && input.busy) {
      // Another button while the gesture's own is held changes nothing: the gestures hear it
      // only to keep a right press from opening a menu.
      if (otherButton(event, pointer)) {
        input.down(at(event), buttonOf(event), modifiersOf(event));
        return;
      }
      // The gesture's own button pressed again, or held no more: its release was lost.
      input.cancel();
    }
    pointer.id = event.pointerId;
    pointer.button = buttonOf(event);
    capture(canvas, event.pointerId);
    input.setPressure(event.pressure);
    input.down(at(event), buttonOf(event), modifiersOf(event), pointerKindOf(event.pointerType));
  };
  // A button pressed while another is held starts nothing during a gesture; the gesture's own
  // button let go ends it, even with another still held.
  const chord = (event: PointerEvent) => {
    if (holdsButton(event.buttons, event.button)) {
      if (!input.busy) pointer.button = buttonOf(event);
      input.down(at(event), buttonOf(event), modifiersOf(event));
    } else if (input.busy) {
      if (buttonOf(event) === pointer.button) pointer.button = null;
      input.up(at(event), modifiersOf(event), buttonOf(event));
    }
  };
  const release = (event: PointerEvent) => {
    if (other(event, pointer) || (input.busy && otherButton(event, pointer))) return;
    // The last button up was not the gesture's own: that one's release was lost.
    const lost = input.busy && pointer.button !== null && buttonOf(event) !== pointer.button;
    pointer.id = null;
    pointer.button = null;
    if (lost) input.cancel();
    else input.up(at(event), modifiersOf(event), buttonOf(event));
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };
  return { press, chord, release };
}

/**
 * Whether a page event is a key event: one that names its key and carries the modifier keys,
 * which is all the board reads from it.
 */
export function isKeyEvent(event: Event): event is KeyboardEvent {
  return typeof Reflect.get(event, "code") === "string" &&
    ["shiftKey", "altKey", "ctrlKey", "metaKey", "repeat"].every((name) =>
      typeof Reflect.get(event, name) === "boolean"
    );
}

/**
 * Whether a key event is Alt alone: its own key, with no other modifier held.
 */
export function loneAlt(event: KeyboardEvent): boolean {
  return Reflect.get(event, "key") === "Alt" && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

function listenToKeys(
  input: ListenedInput,
  pointer: ActivePointer,
  signal: AbortSignal,
  pinch: MacPinch,
): void {
  const options = { signal };
  addEventListener("keydown", (event) => {
    // The page's own keys: a Deno check without the DOM types sees a plain Event here.
    if (!isKeyEvent(event) || typingTarget(event.target)) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (!event.repeat) input.setSpace(true);
      return;
    }
    input.setModifiers(modifiersOf(event));
  }, options);
  addEventListener("keyup", (event) => {
    if (!isKeyEvent(event)) return;
    // A lone Alt let go after measuring (#164) must not open the window's menu bar.
    if (loneAlt(event) && !typingTarget(event.target)) event.preventDefault();
    // A held arrow nudge lands when its key comes up (#1398), wherever focus is by then.
    const key = Reflect.get(event, "key");
    input.releaseKey(heldKeyName(event.code, typeof key === "string" ? key : ""));
    if (event.code === "Space") input.setSpace(false);
    else input.setModifiers(modifiersOf(event));
  }, options);
  // Switching windows mid-drag must not leave a drag, or Space, stuck down; a held nudge lands.
  addEventListener("blur", () => {
    pointer.id = null;
    pointer.button = null;
    pinch.active = false;
    pinch.scale = 1;
    input.blurred();
    input.setEraserEnd(false);
    input.setSpace(false);
  }, options);
}

/**
 * Takes pointer `id` for the canvas, so a drag that leaves it keeps going. A pointer the browser
 * no longer knows (a finger lifted between the event and now) cannot be taken: the browser
 * refuses, and the gesture goes on without the capture rather than stopping.
 */
function capture(canvas: ListenedCanvas, id: number): void {
  try {
    canvas.setPointerCapture(id);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
}
