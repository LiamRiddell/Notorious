/**
 * @module
 * How many frames of the open board can be presented as slides (ADR-0462), kept by the
 * presentations plugin itself as it keeps the slide on screen (`slideShown.ts`): the open board's
 * presentations part sets it whenever the board's frames change and clears it when the board
 * closes or the plugin goes off, and the Present button beside the people on the board reads it,
 * so the button is drawn only when there is something to present.
 */
import { useSyncExternalStore } from "react";

/**
 * The most slides the count holds, so a hostile or broken source cannot make the button read an
 * absurd number. Far above any board's frames.
 */
export const MOST_SLIDES = 1_000_000;

/**
 * A count made safe: a whole number from 0 to MOST_SLIDES. Anything else (not a number, not
 * finite, negative) is 0.
 */
export function safeSlideCount(count: unknown): number {
  if (typeof count !== "number" || !Number.isFinite(count) || count < 1) return 0;
  return Math.min(Math.floor(count), MOST_SLIDES);
}

/**
 * The count of slides, with the views that read it.
 */
export class SlideCountStore {
  #count = 0;
  readonly #listeners = new Set<() => void>();

  /**
   * How many slides the open board has now.
   */
  get count(): number {
    return this.#count;
  }

  /**
   * Keeps `count` (made safe by safeSlideCount) and tells the listeners when it changed.
   */
  set(count: unknown): void {
    const next = safeSlideCount(count);
    if (next === this.#count) return;
    this.#count = next;
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * Calls `listener` after each change; answers how to stop.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}

/**
 * The page's one slide count: one board is on screen at a time.
 */
export const SLIDE_COUNT = new SlideCountStore();

/**
 * The number of slides the open board has, drawn again whenever it changes.
 */
export function useSlideCount(): number {
  return useSyncExternalStore(
    (listener) => SLIDE_COUNT.subscribe(listener),
    () => SLIDE_COUNT.count,
    () => SLIDE_COUNT.count,
  );
}
