/**
 * @module
 * A deadline counted in time the waiting thread could listen (#1436, ADR-0032 addendum). A
 * timer that fires late means the thread that set it was itself busy, and a reply that came
 * meanwhile may still be waiting to be read: the deadline then waits again, for as long as its
 * timer was late and never longer than the deadline itself, so a thread is never called silent
 * for time its listener could not hear it. Before, a core busy for three seconds found every
 * worker's ping unanswered at once and restarted them all.
 *
 * ```mermaid
 * flowchart LR
 *   ARM["Wait for the deadline"] --> FIRED["The timer fires"]
 *   FIRED -->|"on time"| EXPIRE["The deadline has passed"]
 *   FIRED -->|"over 250 ms late:<br/>the listener was busy"| AGAIN["Wait again, as long as it was late,<br/>at most the deadline"] --> FIRED
 * ```
 */

/**
 * How late a timer may fire before the thread that set it counts as having been busy: well
 * past the 15 ms a timer is late on Windows, and well under any deadline it guards.
 */
export const LATE_TIMER_MS = 250;

/**
 * The time a deadline runs on: the real clock, or a test's.
 */
export interface DeadlineClock {
  /**
   * The time now, in milliseconds.
   */
  now(): number;
  /**
   * Runs `run` after `ms`; answers a function that cancels it.
   */
  schedule(run: () => void, ms: number): () => void;
}

/**
 * The real clock.
 */
export const REAL_DEADLINE_CLOCK: DeadlineClock = {
  now: () => performance.now(),
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

/**
 * Calls `expire` once `timeoutMs` of listening time has passed; answers a function that cancels
 * it. A timer that fired more than LATE_TIMER_MS late waits again, for as long as it was late
 * and at most `timeoutMs`, so what reached the thread while it was busy is read first.
 */
export function listeningDeadline(
  timeoutMs: number,
  expire: () => void,
  clock: DeadlineClock = REAL_DEADLINE_CLOCK,
): () => void {
  let cancel = () => {};
  const arm = (waitMs: number) => {
    const due = clock.now() + waitMs;
    cancel = clock.schedule(() => {
      const late = clock.now() - due;
      if (late > LATE_TIMER_MS) arm(Math.min(late, timeoutMs));
      else expire();
    }, waitMs);
  };
  arm(timeoutMs);
  return () => cancel();
}
