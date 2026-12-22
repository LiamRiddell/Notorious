/**
 * @module
 * The pace of a Code Mode run's binding calls (ADR-0413, security review M1). A run's
 * calls take no token from the session's call budget (a script makes up to 2,000 of them, and a
 * session gets 50 a second), so each run has a budget of its own: a burst of RUN_CALL_BURST calls
 * and RUN_CALLS_PER_SECOND after that. A script has no timers, so a call over the budget is not
 * refused: it waits until a call is due, and the run's wall time still ends a run that waits too
 * long. A run of 2,000 calls takes about nine seconds at this pace, and a script that loops on
 * calls cannot peg the core's main thread with the actor's work.
 *
 * ```mermaid
 * flowchart LR
 *   CALL[Binding call] --> TOKEN{A call due?}
 *   TOKEN -->|"yes"| GO[Runs as the agent's command]
 *   TOKEN -->|"no"| WAIT[Waits until one is due] --> TOKEN
 * ```
 */

/**
 * How many calls a run may make at once before it is paced.
 */
export const RUN_CALL_BURST = 200;

/**
 * How many calls a run makes each second once its burst is spent.
 */
export const RUN_CALLS_PER_SECOND = 200;

/**
 * The most a single wait lasts, so a clock that jumps never holds a call for long.
 */
const LONGEST_WAIT_MS = 1_000;

/**
 * One run's call budget, a token bucket.
 */
export class CallPace {
  readonly #burst: number;
  readonly #perSecond: number;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  #tokens: number;
  #refilledAt: number;

  /**
   * A full budget of `burst` calls refilling at `perSecond`; `now` reads the clock in
   * milliseconds and `sleep` waits that long. A burst under 1 or a rate not above 0 is made 1.
   */
  constructor(
    burst: number = RUN_CALL_BURST,
    perSecond: number = RUN_CALLS_PER_SECOND,
    now: () => number = () => performance.now(),
    sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  ) {
    this.#burst = Number.isFinite(burst) && burst >= 1 ? burst : 1;
    this.#perSecond = Number.isFinite(perSecond) && perSecond > 0 ? perSecond : 1;
    this.#now = now;
    this.#sleep = sleep;
    this.#tokens = this.#burst;
    this.#refilledAt = now();
  }

  /**
   * Takes one call from the budget, or answers how many milliseconds until one is due.
   */
  spend(): number | null {
    const now = this.#now();
    const elapsed = Math.max(0, now - this.#refilledAt);
    this.#tokens = Math.min(this.#burst, this.#tokens + (elapsed * this.#perSecond) / 1000);
    this.#refilledAt = now;
    if (this.#tokens >= 1) {
      this.#tokens -= 1;
      return null;
    }
    return Math.ceil(((1 - this.#tokens) * 1000) / this.#perSecond);
  }

  /**
   * Waits until a call is due and takes it. Calls waiting together take their turns, since each
   * takes its token when it wakes.
   */
  async take(): Promise<void> {
    for (let wait = this.spend(); wait !== null; wait = this.spend()) {
      await this.#sleep(Math.min(wait, LONGEST_WAIT_MS));
    }
  }
}
