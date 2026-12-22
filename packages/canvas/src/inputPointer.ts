/**
 * @module
 * The pointer as the scene's input reads it (`sceneInput.ts`): the kind of pointer (#233,
 * ADR-0108), the modifier keys held, and how far and how long a press goes before it is a drag
 * or a long press.
 */
import type { Point } from "./camera.ts";

/**
 * How far the pointer must travel, in screen pixels, before a press becomes a drag.
 */
export const DRAG_THRESHOLD = 3;

/**
 * How long a press must stay within DRAG_THRESHOLD before its drag draws a precise marquee, which
 * takes only blocks at least 90 percent inside it (#162).
 */
export const LONG_PRESS_MS = 500;

/**
 * What a pointer is (#233, ADR-0108): a mouse, a pen, which the board reads as a mouse, or a
 * finger.
 */
export type PointerKind = "mouse" | "pen" | "touch";

/**
 * How far a finger reaches for a handle, a connection dot, a line or a line's end, in screen
 * pixels, where a mouse or a pen reaches 6 or 7 (#233). The drawn handles keep their size.
 */
export const TOUCH_REACH = 24;

/**
 * How far a finger must travel, in screen pixels, before its press becomes a drag: a finger
 * resting on glass moves more than a mouse does, so DRAG_THRESHOLD would turn a long press
 * into a drag.
 */
export const TOUCH_DRAG_THRESHOLD = 10;

/**
 * The kind of pointer an event's `pointerType` names; anything else is read as a mouse.
 */
export function pointerKindOf(pointerType: unknown): PointerKind {
  return pointerType === "touch" || pointerType === "pen" ? pointerType : "mouse";
}

/**
 * How far a press on a connection dot travels before it draws a connector, in screen pixels:
 * more than a drag elsewhere, as the reference whiteboard's dots catch presses meant for the block
 * (#113).
 */
export const DOT_THRESHOLD = 6;

/**
 * The modifier keys held during an event. `command` is Ctrl on Windows and Linux and Command
 * on macOS.
 */
export interface Modifiers {
  readonly shift: boolean;
  readonly alt: boolean;
  readonly command: boolean;
}

/**
 * No modifier keys held.
 */
export const NO_MODIFIERS: Modifiers = Object.freeze({ shift: false, alt: false, command: false });

/**
 * Whether a point has finite coordinates; the gestures ignore any other, so a broken event
 * can never put the camera or a block at NaN or Infinity.
 */
export function finite(point: Point): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}
