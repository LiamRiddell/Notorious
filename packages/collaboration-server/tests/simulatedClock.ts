/**
 * @module
 * A simulated clock for the collaboration tests: time moves only when the test advances it,
 * and timers run in time order as it passes them. An hour of collaboration then runs in
 * seconds, and every run with the same seed takes exactly the same course.
 */
import type { ActorClock } from "../module.ts";

interface Timer {
  readonly at: number;
  readonly order: number;
  readonly run: () => void;
  canceled: boolean;
}

/**
 * A clock that only moves when told to.
 */
export class SimulatedClock implements ActorClock {
  #now: number;
  #order = 0;
  #timers: Timer[] = [];

  constructor(start = Date.UTC(2026, 9, 5, 9, 0, 0)) {
    this.#now = start;
  }

  now = (): number => this.#now;

  schedule = (run: () => void, ms: number): () => void => {
    const timer: Timer = {
      at: this.#now + Math.max(0, ms),
      order: this.#order++,
      run,
      canceled: false,
    };
    this.#timers.push(timer);
    return () => {
      timer.canceled = true;
    };
  };

  /**
   * Sets the clock `ms` forward or back with no time passing, as a person or the system does when
   * it changes the time. A timer is a length of time, so each one waiting moves with the clock and
   * still fires after the same wait.
   */
  jump(ms: number): void {
    this.#now += ms;
    this.#timers = this.#timers.filter((timer) => !timer.canceled).map((timer) => ({
      ...timer,
      at: timer.at + ms,
    }));
  }

  /**
   * Moves time forward by `ms`, running every timer due on the way, in order.
   */
  advance(ms: number): void {
    const end = this.#now + ms;
    for (;;) {
      this.#timers = this.#timers.filter((timer) => !timer.canceled);
      let next: Timer | undefined;
      for (const timer of this.#timers) {
        if (timer.at > end) continue;
        if (
          next === undefined || timer.at < next.at ||
          (timer.at === next.at && timer.order < next.order)
        ) {
          next = timer;
        }
      }
      if (next === undefined) break;
      next.canceled = true;
      this.#now = Math.max(this.#now, next.at);
      next.run();
    }
    this.#now = end;
  }
}

/**
 * Lets every queued microtask run: in-process messages and the replies they cause.
 */
export async function settle(rounds = 25): Promise<void> {
  for (let i = 0; i < rounds; i++) await null;
}

/**
 * Handles queued messages at once, so a test sees each reply as soon as it sends.
 */
export const AT_ONCE = (run: () => void): void => run();
