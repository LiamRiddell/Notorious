/**
 * @module
 * A clock the tests move on by hand, so a five-minute wait passes at once.
 */
import type { ResidencyClock } from "../src/boardResidency.ts";

/**
 * One wait on the fake clock.
 */
interface Scheduled {
  readonly at: number;
  readonly run: () => void;
}

/**
 * A clock that stands still until `advance` moves it, running each wait that falls due, in
 * the order they fall due.
 */
export class FakeClock implements ResidencyClock {
  #time = 0;
  readonly #waits = new Set<Scheduled>();

  /**
   * The time now, in milliseconds since the clock was made.
   */
  now(): number {
    return this.#time;
  }

  /**
   * Runs `run` once the clock has moved on by `delayMs`; answers a function that cancels it.
   */
  schedule(run: () => void, delayMs: number): () => void {
    const wait: Scheduled = { at: this.#time + delayMs, run };
    this.#waits.add(wait);
    return () => this.#waits.delete(wait);
  }

  /**
   * How many waits are under way.
   */
  get waiting(): number {
    return this.#waits.size;
  }

  /**
   * Moves the clock on by `ms`, running every wait that falls due on the way.
   */
  advance(ms: number): void {
    const until = this.#time + ms;
    for (;;) {
      // The earliest wait due by `until`; waits a run schedules count too.
      let next: Scheduled | null = null;
      for (const wait of this.#waits) {
        if (wait.at <= until && (next === null || wait.at < next.at)) next = wait;
      }
      if (next === null) break;
      this.#waits.delete(next);
      this.#time = Math.max(this.#time, next.at);
      next.run();
    }
    this.#time = until;
  }
}
