/**
 * @module
 * The timer the board on screen shows (#993, ADR-0240), kept by the timers plugin itself
 * (ADR-0364) rather than in the app's board store: the open board's part sets it whenever the
 * shown timer changes, and the card reads it. Only the part that set it can clear it, so a board
 * closing after the next one opened never takes the next board's timer away.
 */
import { useSyncExternalStore } from "react";
import type { ShownTimer } from "./boardTimer.ts";

/**
 * The shown timer and who set it, with the views that draw it.
 */
export class ShownTimerStore {
  #shown: ShownTimer | null = null;
  #setBy: object | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * The timer shown now, or null.
   */
  get shown(): ShownTimer | null {
    return this.#shown;
  }

  /**
   * Shows `shown` for the board part `by`.
   */
  set(by: object, shown: ShownTimer | null): void {
    this.#setBy = by;
    if (shown === this.#shown) return;
    this.#shown = shown;
    this.#tell();
  }

  /**
   * Shows no timer, when `by` is the part that set the one shown.
   */
  clear(by: object): void {
    if (this.#setBy !== by) return;
    this.#setBy = null;
    if (this.#shown === null) return;
    this.#shown = null;
    this.#tell();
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

  #tell(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * The page's one shown timer: one board is on screen at a time.
 */
export const SHOWN_TIMER: ShownTimerStore = new ShownTimerStore();

/**
 * The timer shown now, drawn again as it changes.
 */
export function useShownTimer(store: ShownTimerStore = SHOWN_TIMER): ShownTimer | null {
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.shown,
    () => store.shown,
  );
}
