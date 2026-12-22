/**
 * @module
 * A worker that won't stop is never stacked (ADR-0451). `Worker.terminate()` does not end a
 * worker that is busy (Deno 2.9.8, measured on Windows on 19 November 2026): a worker in a loop
 * runs on after it, its `finally` blocks and microtasks still run once the loop returns, and only
 * its timers never fire. A supervisor that restarted such a worker blindly would start one
 * runaway beside another until the process ran out of memory.
 *
 * So every worker a supervisor starts shares a small buffer with it, its life:
 * - slot 0, the life word: BUSY while the worker is running code, IDLE once its event loop turns,
 *   ENDED once it said it ended;
 * - slot 1, the stop flag, which the supervisor sets before it ends the worker;
 * - slot 2, the beat, a counter the worker raises each time it marks itself BUSY, so a supervisor
 *   that finds the worker silent can tell one whose loop has run since (starved or slow) from one
 *   that has not (hung), ADR-0601.
 *
 * The worker marks itself BUSY on each message (`serveWorker`) and at each `pulse()` of a long
 * loop, and IDLE through a zero timer, which fires only once the loop has turned. A pulse with the
 * stop flag set throws `worker.stop-requested`, so our own loops end within the grace.
 *
 * The supervisor stops a worker with `stopWorker`: it sets the stop flag, waits up to the grace
 * for the word to leave BUSY, ends the worker, and keeps one still BUSY in this thread's ledger of
 * runaways. Before it starts any worker it asks `assertMayStart`: one runaway is tolerated, since
 * it ends once its loop returns; a second means this thread can no longer stop what it starts, so
 * nothing more is started and `worker.runaways` (recovery `restart-app`) goes to every listener
 * `onRunaways` named, which hands it to the watchdog above.
 *
 * ```mermaid
 * flowchart LR
 *   STOP["stopWorker"] --> FLAG["stop flag set"] --> GRACE{"left BUSY within the grace?"}
 *   GRACE -->|"yes"| END["terminate: ended"]
 *   GRACE -->|"no"| LEDGER["terminate, and kept in the ledger"]
 *   START["assertMayStart"] --> COUNT{"runaways still BUSY"}
 *   COUNT -->|"0 or 1"| GO["start the worker"]
 *   COUNT -->|"2"| ESCALATE["worker.runaways: restart the app"]
 * ```
 */
import {
  CanceledError,
  type ErrorPart,
  LimitExceededError,
  TimeoutError,
} from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";

/**
 * Where a worker's life word stands.
 */
export const LIFE = Object.freeze({ IDLE: 0, BUSY: 1, ENDED: 2 });

/**
 * The slots of a life: the word, the stop flag and the beat.
 */
const WORD = 0;
const STOP = 1;
const BEAT = 2;

/**
 * The bytes of a life's shared buffer: three 32-bit slots.
 */
export const LIFE_BYTES = 12;

/**
 * How long a stopped worker has to leave BUSY before it is ended and counted a runaway: long
 * enough for a pulsing loop to see the stop flag and return, short enough that a restart is not
 * held up.
 */
export const STOP_GRACE_MS = 250;

/**
 * How often a stop reads the life word while it waits out the grace.
 */
const STOP_POLL_MS = 10;

/**
 * The most runaways one thread tolerates; one more and it starts nothing.
 */
export const MAX_RUNAWAYS = 1;

/**
 * The message a supervisor sends first, handing a worker its life.
 */
export const LIFE_MESSAGE = "worker.life";

/**
 * A new life for a worker about to start: IDLE, with no stop asked.
 */
export function newWorkerLife(): Int32Array {
  return new Int32Array(new SharedArrayBuffer(LIFE_BYTES));
}

/**
 * The message that hands `life` to its worker.
 */
export function lifeMessage(
  life: Int32Array,
): { readonly type: string; readonly life: SharedArrayBuffer } {
  if (!(life.buffer instanceof SharedArrayBuffer)) {
    // A life made by newWorkerLife always sits on a shared buffer; anything else shares nothing.
    return { type: LIFE_MESSAGE, life: new SharedArrayBuffer(LIFE_BYTES) };
  }
  return { type: LIFE_MESSAGE, life: life.buffer };
}

// ---------------------------------------------------------------------------------------------
// The worker's side.

/**
 * This thread's own life, once its supervisor handed it one; null on a thread nobody supervises.
 */
let own: Int32Array | null = null;

/**
 * Whether a zero timer that marks this thread IDLE is already waiting.
 */
let idleWaiting = false;

/**
 * Takes the life a supervisor's first message hands this thread. Answers true when `data` was
 * that message (well formed or not), so the caller takes nothing more from it.
 */
export function adoptWorkerLife(data: unknown): boolean {
  if (typeof data !== "object" || data === null || !("type" in data)) return false;
  if (data.type !== LIFE_MESSAGE) return false;
  const buffer = "life" in data ? data.life : null;
  // A life of the wrong shape is ignored: the thread runs on as one nobody supervises this way.
  if (buffer instanceof SharedArrayBuffer && buffer.byteLength >= LIFE_BYTES) {
    own = new Int32Array(buffer, 0, 3);
  }
  return true;
}

/**
 * Forgets this thread's life; for the tests, which serve several scopes on one thread.
 */
export function forgetWorkerLife(): void {
  own = null;
  idleWaiting = false;
}

/**
 * Marks this thread IDLE. Once a stop was asked no timer fires again, so it is written at once.
 */
function markIdle(): void {
  idleWaiting = false;
  if (own !== null && Atomics.load(own, WORD) === LIFE.BUSY) {
    Atomics.store(own, WORD, LIFE.IDLE);
  }
}

/**
 * Marks this thread BUSY until its event loop next turns, when a zero timer marks it IDLE again.
 * A thread asked to stop is marked IDLE as soon as the code running now returns, since its
 * timers never fire after it is ended.
 */
export function markBusy(): void {
  if (own === null) return;
  Atomics.store(own, WORD, LIFE.BUSY);
  Atomics.add(own, BEAT, 1);
  if (Atomics.load(own, STOP) !== 0) {
    queueMicrotask(markIdle);
    return;
  }
  if (idleWaiting) return;
  idleWaiting = true;
  setTimeout(markIdle, 0);
}

/**
 * Marks this thread IDLE once the code running now returns, when a stop was asked: called where a
 * task ends, since a thread ended mid-task runs to its end but never fires its timers again.
 */
export function idleIfStopped(): void {
  if (own !== null && Atomics.load(own, STOP) !== 0) queueMicrotask(markIdle);
}

/**
 * Marks this thread ENDED: it said it is done, and needs no stopping.
 */
export function markEnded(): void {
  if (own !== null) Atomics.store(own, WORD, LIFE.ENDED);
}

/**
 * Whether this thread's supervisor asked it to stop.
 */
export function stopRequested(): boolean {
  return own !== null && Atomics.load(own, STOP) !== 0;
}

/**
 * Throws `worker.stop-requested` when this thread's supervisor asked it to stop: a long loop of
 * ours calls it (through `pulse`) so it ends within the grace.
 */
export function throwIfStopRequested(part: ErrorPart = "core"): void {
  if (!stopRequested()) return;
  throw new CanceledError({
    code: "worker.stop-requested",
    message: "the worker was asked to stop",
    part,
  });
}

// ---------------------------------------------------------------------------------------------
// The supervisor's side.

/**
 * The lives of workers this thread stopped while they were still BUSY, with the part each was.
 */
const RUNAWAYS = new Map<
  Int32Array,
  { readonly part: ErrorPart; readonly ledger: string | undefined }
>();

/**
 * Who is told when this thread can no longer stop what it starts.
 */
const RUNAWAY_LISTENERS = new Set<(error: LimitExceededError) => void>();

/**
 * What a supervisor reads of a worker without asking it: how often the worker has marked itself
 * busy (a counter that only rises, and wraps), and whether it is running code now.
 */
export interface WorkerVitals {
  readonly beat: number;
  readonly busy: boolean;
}

/**
 * Reads `life`'s vitals. A worker that is silent but whose beat has moved since the supervisor
 * last looked ran code meanwhile: it is slow or starved, not dead (ADR-0601).
 */
export function vitalsOf(life: Int32Array): WorkerVitals {
  return { beat: Atomics.load(life, BEAT), busy: Atomics.load(life, WORD) === LIFE.BUSY };
}

/**
 * Whether a stopped worker's life still says it is running.
 */
function stillBusy(life: Int32Array): boolean {
  return Atomics.load(life, WORD) === LIFE.BUSY;
}

/**
 * The runaways this thread still counts in `ledger`, once those that ended are let go. Without a
 * ledger they are the core's own, which `assertMayStart` weighs; a worker stopped into a named
 * ledger (Code Mode's hosts, whose scripts an agent writes) is counted in that ledger alone.
 */
export function runawayCount(ledger?: string): number {
  let count = 0;
  for (const [life, runaway] of RUNAWAYS) {
    if (!stillBusy(life)) RUNAWAYS.delete(life);
    else if (runaway.ledger === ledger) count += 1;
  }
  return count;
}

/**
 * Forgets every runaway and listener; for the tests, which stop runaways on purpose.
 */
export function forgetRunaways(): void {
  RUNAWAYS.clear();
  RUNAWAY_LISTENERS.clear();
}

/**
 * Tells `listener` when this thread holds more runaways than it tolerates; answers a function
 * that stops telling it.
 */
export function onRunaways(listener: (error: LimitExceededError) => void): () => void {
  RUNAWAY_LISTENERS.add(listener);
  return () => RUNAWAY_LISTENERS.delete(listener);
}

/**
 * Refuses to start a `part` worker while this thread holds more runaways than it tolerates:
 * throws `worker.runaways`, whose recovery is to restart the app, and tells each listener first.
 */
export function assertMayStart(part: ErrorPart): void {
  const count = runawayCount();
  if (count <= MAX_RUNAWAYS) return;
  const error = new LimitExceededError({
    code: "worker.runaways",
    message: `${count} stopped workers are still running, so no ${part} worker is started`,
    context: { runaways: count, limit: MAX_RUNAWAYS },
  });
  for (const listener of RUNAWAY_LISTENERS) {
    try {
      listener(error);
    } catch (failure) {
      // A listener that throws is logged; the refusal below stands either way.
      logFailure(failure, "core");
    }
  }
  throw error;
}

/**
 * Refuses to start a worker of a named ledger while that ledger holds `limit` runaways or more:
 * throws `codemode.paused`, a refusal that tells no listener, so the stuck workers of a script an
 * agent wrote can pause that feature without restarting the app (final pass F1 of the Code Mode
 * review). The ledger's runaways leave the count when they end.
 */
export function assertLedgerMayStart(ledger: string, limit: number, part: ErrorPart): void {
  const count = runawayCount(ledger);
  if (count < limit) return;
  throw new LimitExceededError({
    code: "codemode.paused",
    message:
      `${count} stopped ${part} workers are still running, so no more are started until they end`,
    part,
    context: { runaways: count, limit },
  });
}

/**
 * How a stop ended: the worker left BUSY in time, or it is kept as a runaway.
 */
export type StopOutcome = "ended" | "runaway";

/**
 * How `stopWorker` waits; the tests give a shorter grace.
 */
export interface StopOptions {
  readonly part: ErrorPart;
  /**
   * The named ledger a runaway is kept in, apart from the core's own; the core's when left out.
   */
  readonly ledger?: string;
  readonly graceMs?: number;
}

/**
 * Stops a worker: sets its stop flag, waits up to the grace for its life to leave BUSY, ends it,
 * and keeps one still BUSY as a runaway, logged as `worker.runaway`. Never throws.
 */
export async function stopWorker(
  life: Int32Array,
  terminate: () => void,
  options: StopOptions,
): Promise<StopOutcome> {
  Atomics.store(life, STOP, 1);
  const graceMs = options.graceMs ?? STOP_GRACE_MS;
  const until = performance.now() + graceMs;
  while (stillBusy(life) && performance.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(STOP_POLL_MS, graceMs)));
  }
  try {
    terminate();
  } catch (failure) {
    // A worker that will not be ended is logged; its life still tells whether it runs.
    logFailure(failure, "core");
  }
  if (!stillBusy(life)) return "ended";
  RUNAWAYS.set(life, { part: options.part, ledger: options.ledger });
  logFailure(
    new TimeoutError({
      code: "worker.runaway",
      message:
        `a ${options.part} worker was still running ${graceMs} ms after it was asked to stop`,
      part: options.part,
      context: { graceMs, runaways: RUNAWAYS.size, ledger: options.ledger ?? "core" },
    }),
    options.part,
  );
  return "runaway";
}
