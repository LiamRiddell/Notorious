/**
 * @module
 * A thread's sign of life while one long task keeps it busy (#1436, ADR-0032 addendum). A board
 * worker applying a run of 10,000 calls as one change cannot read the core's ping until the
 * change is in, and on a busy machine that took longer than the supervisor's three seconds of
 * silence: the supervisor restarted a worker that was working, and the run was refused as
 * "closed". The loops that can run that long call `pulse` as they go. Once one task has run for
 * PULSE_MS, a pulse posts a working notice to the core, and again every PULSE_MS after; the
 * supervisor takes a thread it heard from as working, never as silent. A task shorter than
 * PULSE_MS posts nothing, and a thread that posts nothing for three seconds is restarted as
 * before.
 *
 * ```mermaid
 * flowchart LR
 *   LOOP["A long loop<br/>calls pulse()"] -->|"the task has run 500 ms"| NOTICE["Working notice<br/>to the core"]
 *   LOOP -->|"sooner, or no worker"| NOTHING["Nothing is sent"]
 *   NOTICE --> SUPERVISOR["Supervisor: heard from,<br/>so working, not silent"]
 * ```
 */
import type { WorkingNotice } from "./messages.ts";
import { markBusy, throwIfStopRequested } from "./workerLife.ts";

// A thread's life (ADR-0451) is the other half of its signs of life, and is exported with them.
export * from "./workerLife.ts";

/**
 * How long one task runs before a pulse says the thread is working, and how far apart the
 * notices that follow are: a sixth of the supervisor's three seconds of silence.
 */
export const PULSE_MS = 500;

/**
 * Where this thread's working notices go, set once its worker is served; null on a thread that
 * nobody supervises (the core's own, or a test's), where a pulse sends nothing.
 */
let postNotice: ((notice: WorkingNotice) => void) | null = null;

/**
 * The clock pulses read: the real one unless a test gives its own.
 */
let clock: () => number = () => performance.now();

/**
 * Whether the task now running has pulsed yet; false between tasks.
 */
let inTask = false;

/**
 * When the last working notice went, or when the task now running started.
 */
let lastNotice = 0;

/**
 * Sends this thread's working notices with `post` from now on, or nowhere with null, timed by
 * `now`. A served worker sets it (`serveWorker`); the tests set it, with a clock of their own,
 * to read what a pulse sends.
 */
export function sendPulsesTo(
  post: ((notice: WorkingNotice) => void) | null,
  now: () => number = () => performance.now(),
): void {
  postNotice = post;
  clock = now;
  inTask = false;
}

/**
 * Says the thread is still at work: called from inside a loop that can run for seconds, it
 * costs one clock read, and posts a working notice once the task has run for PULSE_MS and every
 * PULSE_MS after.
 */
export function pulse(): void {
  // The thread's life says it is running, and a stop its supervisor asked for ends the loop here
  // (ADR-0451), since terminating a busy worker does not.
  markBusy();
  throwIfStopRequested();
  if (postNotice === null) return;
  const now = clock();
  if (!inTask) {
    // The first pulse of a task notes when it started; the task ends when the thread's stack
    // empties, which runs the microtasks, so the next task starts its count afresh.
    inTask = true;
    lastNotice = now;
    queueMicrotask(() => {
      inTask = false;
    });
    return;
  }
  if (now - lastNotice < PULSE_MS) return;
  lastNotice = now;
  postNotice({ type: "working" });
}
