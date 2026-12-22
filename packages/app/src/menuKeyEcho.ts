/**
 * @module
 * The browser's own contextmenu event that follows the menu key (ADR-0565). On Windows the menu
 * key and Shift+F10 raise a contextmenu event of their own, on key down in some browsers and on
 * key up in others, after the panel already asked Home for the project's menu from the key. That
 * second event is an echo of the first ask and is skipped; any other contextmenu event is a real
 * ask and is never skipped.
 *
 * An event is an echo only when both hold: it is not a mouse right press (a mouse right press has
 * `button` 2, so a person who right clicks a row is always heard, even a moment after the key),
 * and the menu key is down now or was let go less than {@link ECHO_MS} ago. Time is read from a
 * monotonic clock by the caller; a reading that runs backwards, or is not a number, is no echo,
 * so a bad clock can only let a duplicate through, never swallow an ask. A key reported down for
 * longer than {@link STALE_HOLD_MS} is taken as lost (focus left before its key up) and no echo.
 */

/**
 * How long after the menu key is let go its own contextmenu event still counts as the echo.
 */
export const ECHO_MS = 400;

/**
 * How long a menu key can be held before it is taken as a key up that never arrived.
 */
export const STALE_HOLD_MS = 5_000;

/**
 * Whether the menu key is down, and when that last changed.
 */
export interface MenuKeyState {
  readonly down: boolean;
  readonly at: number;
}

/**
 * The state before any menu key.
 */
export const NO_MENU_KEY: MenuKeyState = { down: false, at: Number.NEGATIVE_INFINITY };

/**
 * The state after the menu key goes down at `now`.
 */
export function menuKeyDown(now: number): MenuKeyState {
  return { down: true, at: now };
}

/**
 * The state after the menu key is let go at `now`.
 */
export function menuKeyUp(now: number): MenuKeyState {
  return { down: false, at: now };
}

/**
 * Whether a contextmenu event is the echo of the menu key the panel already answered.
 */
export function isMenuKeyEcho(
  state: MenuKeyState,
  now: number,
  event: { readonly button: number },
): boolean {
  if (event.button === 2 || !Number.isFinite(now)) return false;
  const elapsed = now - state.at;
  if (!(elapsed >= 0)) return false;
  return state.down ? elapsed < STALE_HOLD_MS : elapsed < ECHO_MS;
}
