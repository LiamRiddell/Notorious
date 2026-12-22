/**
 * @module
 * The long press of the scene's input (#162, `sceneInput.ts`): a press held still for
 * LONG_PRESS_MS draws a precise marquee when it is dragged, and a finger's opens the menu when it
 * is lifted (#233). The clock times one press at a time.
 */
import { LONG_PRESS_MS } from "./inputPointer.ts";

/**
 * Runs `run` once after `ms` milliseconds, answering what stops it.
 */
export type Timer = (ms: number, run: () => void) => () => void;

/**
 * A press being timed for a long press (#162): the press, what stops its timer, whether the
 * timer ran out with the press still under way, and whether its drag then draws a precise
 * marquee (a finger's long press on a selected block or a line only opens the menu, #233).
 */
interface LongPress {
  readonly press: object;
  readonly marquee: boolean;
  stop: () => void;
  armed: boolean;
}

/**
 * The page's own timer, for a host that gives none.
 */
export function pageTimer(ms: number, run: () => void): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

/**
 * Times the press a long press may come of: one at a time, ended by any change of gesture.
 */
export class LongPressClock {
  #held: LongPress | null = null;

  /**
   * Starts timing `press` with `after`: once LONG_PRESS_MS pass with this press still timed and
   * `still` true (the press is still under way), it is armed, and `armed` runs when its drag
   * draws a precise marquee.
   */
  start(
    after: Timer,
    press: object,
    marquee: boolean,
    still: () => boolean,
    armed: () => void,
  ): void {
    const entry: LongPress = { press, marquee, stop: () => {}, armed: false };
    this.#held = entry;
    entry.stop = after(LONG_PRESS_MS, () => {
      if (this.#held !== entry || !still()) return;
      entry.armed = true;
      if (marquee) armed();
    });
  }

  /**
   * Ends a long press timed for a press other than `gesture`. Answers true when one was armed and
   * `gesture` is none, so the crosshair it showed goes back to what a press would do.
   */
  end(gesture: { readonly kind: string }): boolean {
    const held = this.#held;
    if (held === null || held.press === gesture) return false;
    held.stop();
    this.#held = null;
    return held.armed && gesture.kind === "none";
  }

  /**
   * Whether `press` was held still long enough for its drag to draw a precise marquee.
   */
  longPressed(press: object): boolean {
    const held = this.#held;
    return held !== null && held.press === press && held.armed && held.marquee;
  }

  /**
   * Whether `press` was held still for LONG_PRESS_MS, whatever its drag would draw: a finger's
   * release then opens the menu at the finger (#233).
   */
  heldStill(press: object): boolean {
    const held = this.#held;
    return held !== null && held.press === press && held.armed;
  }
}
