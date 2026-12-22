/**
 * @module
 * The clock and timers a board actor uses, injectable so a simulated hour runs in seconds.
 */

/**
 * Runs `run` after `ms` milliseconds; answers a function that cancels it.
 */
export type Schedule = (run: () => void, ms: number) => () => void;

/**
 * The clock and timers an actor uses, injectable so a simulated hour can run in seconds.
 */
export interface ActorClock {
  now(): number;
  schedule: Schedule;
}

/**
 * The real clock.
 */
export const REAL_CLOCK: ActorClock = Object.freeze({
  now: () => Date.now(),
  schedule: (run: () => void, ms: number) => {
    const id = setTimeout(run, ms);
    return () => clearTimeout(id);
  },
});
