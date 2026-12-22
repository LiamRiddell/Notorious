/**
 * @module
 * Whether the timer's setup is open and whether focus is asked for the timer's island (#1908),
 * kept by the timers plugin itself as the shown timer is (ADR-0364): the View menu's Timer row and
 * Ctrl+Alt+T set it through `app.timer.setup`, and the board's timer view reads it. A request to
 * focus the island is a counter, so a second press asks again.
 */
import { useSyncExternalStore } from "react";

/**
 * What the setup and the island are asked to do.
 */
export interface TimerSetupState {
  readonly open: boolean;
  /**
   * How many times focus was asked for the island.
   */
  readonly focusAsked: number;
}

/**
 * The setup's state with the views that draw it.
 */
export class TimerSetupStore {
  #state: TimerSetupState = { open: false, focusAsked: 0 };
  readonly #listeners = new Set<() => void>();

  /**
   * The state now: the same object until something changes.
   */
  get state(): TimerSetupState {
    return this.#state;
  }

  /**
   * Opens the setup, or closes it with false.
   */
  setOpen(open: boolean): void {
    if (open === this.#state.open) return;
    this.#set({ ...this.#state, open });
  }

  /**
   * Asks for focus on the timer's island, closing the setup.
   */
  askFocus(): void {
    this.#set({ open: false, focusAsked: this.#state.focusAsked + 1 });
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

  #set(next: TimerSetupState): void {
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * The page's one setup state: one board is on screen at a time.
 */
export const TIMER_SETUP: TimerSetupStore = new TimerSetupStore();

/**
 * The setup state, drawn again as it changes.
 */
export function useTimerSetup(store: TimerSetupStore = TIMER_SETUP): TimerSetupState {
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.state,
    () => store.state,
  );
}
