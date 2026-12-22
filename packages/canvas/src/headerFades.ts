/**
 * @module
 * The fades of a block header (design specification 3.9), each a web animation of the element's own
 * opacity (and, for the action pill, its `translate`, which composes with the transform the layer
 * places it with), so the style the layer writes is already the end of every one and nothing is
 * left to take away:
 *
 * | What | From | Duration | Curve | Reduced motion |
 * | --- | --- | --- | --- | --- |
 * | Action pill appears | 4 px toward the name pill, opacity 0 | `duration-fast` | `ease-standard` | Opacity only |
 * | Action pill leaves | | `duration-fast` | `ease-exit` | Gone at once |
 * | The names layer returns after a zoom | opacity 0 | `duration-fast` | `ease-standard` | At once |
 *
 * No header fades by itself as a zoom changes its form: the names layer rests while the zoom changes
 * and returns once, with one fade of its own (ADR-0503, which supersedes the zoom clause of
 * ADR-0492), so a zoom over thousands of blocks restyles no header.
 */
import { DURATION, EASING, motionPolicy } from "@notorious/ui/motion";

/**
 * How far an action pill travels as it appears, in screen pixels: `space-1`, written as the token
 * so the animation follows the kit, divided by the board's zoom because the layer is in board units.
 */
const TRAVEL = "calc(var(--space-1) * -1 / var(--board-zoom))";

/**
 * What a fade needs of an element: the web animations API's `animate`, which a test's stand-in may
 * leave out (the change then swaps at once).
 */
export interface Fadable {
  animate?(
    keyframes: { transform?: string; opacity?: number; translate?: string }[],
    options: { duration: number; easing: string },
  ): unknown;
}

/**
 * A running animation, as far as the layer reads it: it can be told when it ends.
 */
interface Running {
  onfinish: (() => void) | null;
}

/**
 * Whether `value` is a running animation the layer can wait on.
 */
function isRunning(value: unknown): value is Running {
  return typeof value === "object" && value !== null && "onfinish" in value;
}

/**
 * Fades `element` in over `duration-fast` on `ease-standard`, and with `travel` slides it in from
 * `space-1` toward the name pill (the action pill's). Under reduced motion a header swaps at once
 * and an action pill fades without the travel.
 */
export function appear(
  element: Fadable,
  travel: boolean,
  reduced: () => boolean = () => motionPolicy.reduced(),
): void {
  const still = reduced();
  if (still && !travel) return;
  const from = travel && !still ? { opacity: 0, translate: `${TRAVEL} 0` } : { opacity: 0 };
  const to = travel && !still ? { opacity: 1, translate: "0 0" } : { opacity: 1 };
  element.animate?.([from, to], {
    duration: DURATION["duration-fast"],
    easing: EASING["ease-standard"],
  });
}

/**
 * Fades `element` out over `duration-fast` on `ease-exit` and then calls `done`; at once when
 * motion is reduced or the element cannot animate. `done` runs exactly once.
 */
export function leave(
  element: Fadable,
  done: () => void,
  reduced: () => boolean = () => motionPolicy.reduced(),
): void {
  if (reduced()) return done();
  const running = element.animate?.([{ opacity: 1 }, { opacity: 0 }], {
    duration: DURATION["duration-fast"],
    easing: EASING["ease-exit"],
  });
  if (!isRunning(running)) return done();
  running.onfinish = done;
}
