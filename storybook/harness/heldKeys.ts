/// <reference lib="dom" />
/**
 * @module
 * Keys held down across a gesture, for play functions: a press that stays down (Space for a
 * temporary hand, an arrow held for a nudge) and its release later, each sent to the window as
 * the browser sends it, with the physical key's `code` so the board reads it on any layout
 * (gestures.ts's `pressKey` presses and lets go at once, for keys that do one thing).
 */
import { animationFrames } from "./gestures.ts";

/**
 * The modifiers a held key is sent with.
 */
export interface HeldModifiers {
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  /**
   * Whether this is the key repeating while held.
   */
  readonly repeat?: boolean;
}

/**
 * Sends one key event of `key` (its `code` too) to the window.
 */
function sendKey(
  type: "keydown" | "keyup",
  key: string,
  code: string,
  modifiers: HeldModifiers,
): void {
  globalThis.dispatchEvent(
    new KeyboardEvent(type, {
      key,
      code,
      bubbles: true,
      cancelable: true,
      composed: true,
      ...modifiers,
    }),
  );
}

/**
 * Presses `key` and keeps it down, then waits a frame so the board has heard it.
 */
export async function holdKey(
  key: string,
  code: string,
  modifiers: HeldModifiers = {},
): Promise<void> {
  sendKey("keydown", key, code, modifiers);
  await animationFrames(1);
}

/**
 * Lets go of `key`, then waits two frames so the board has done what the release does.
 */
export async function releaseKey(
  key: string,
  code: string,
  modifiers: HeldModifiers = {},
): Promise<void> {
  sendKey("keyup", key, code, modifiers);
  await animationFrames(2);
}

/**
 * Presses and lets go of `key` with its `code`, as one key press: for the keys the board reads by
 * where they are on the keyboard (Shift+1 and Shift+2 fit, whatever the layout types).
 */
export async function pressCode(
  key: string,
  code: string,
  modifiers: HeldModifiers = {},
): Promise<void> {
  sendKey("keydown", key, code, modifiers);
  sendKey("keyup", key, code, modifiers);
  await animationFrames(2);
}
