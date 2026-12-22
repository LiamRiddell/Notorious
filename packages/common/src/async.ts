/**
 * @module
 * Waiting helpers every package shares: a pause of some milliseconds, the next turn of the timer
 * queue, and a yield of the thread that does not wait for a timer. Both use the web platform's `setTimeout`, which the page, every worker and the core
 * all have; neither can be canceled, so a wait that must stop early keeps its own timer.
 */

/**
 * The longest pause one timer takes: past it, the platform fires the timer at once.
 */
export const MAX_DELAY_MS = 2_147_483_647;

/**
 * The milliseconds a pause of `ms` hands the timer: a negative number or NaN is no time, and one
 * past {@link MAX_DELAY_MS}, infinity included, is that longest time instead of firing at once.
 *
 * @param ms How long the caller asked to wait.
 * @returns From 0 to {@link MAX_DELAY_MS}.
 */
export function heldDelayMs(ms: number): number {
  return ms > 0 ? Math.min(ms, MAX_DELAY_MS) : 0;
}

/**
 * A promise that settles after `ms` milliseconds, held as {@link heldDelayMs} says.
 *
 * @param ms How long to wait.
 * @returns A promise that settles with nothing and never rejects.
 */
export function delay(ms: number): Promise<void> {
  const wait = heldDelayMs(ms);
  return new Promise((resolve) => setTimeout(resolve, wait));
}

/**
 * A promise that settles on the next turn of the timer queue, after every message and timer
 * already waiting has run. A timer, not an animation frame, so it settles in a hidden or
 * minimized window too.
 *
 * @returns A promise that settles with nothing and never rejects.
 */
export function nextTimerTurn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * How long the thread may go on yielding through messages before a yield waits for the timers too.
 */
export const TIMER_TURN_EVERY_MS = 40;

/**
 * When a timer turn last came round, or null before the first yield.
 */
let timersServedAt: number | null = null;

/**
 * Gives the thread back for a turn: a promise that settles after the messages already waiting
 * have run, which lets the work of a slicer's neighbors (a keystroke's message, a worker's ping,
 * the next batch from a port) interleave with its slices.
 *
 * `setTimeout(0)` is no turn on Windows: the platform's timer ticks every 15.6 ms, so every
 * yield through it costs a tick however little there is to wait for (median 15.7 ms over 300
 * calls), and a batch cut into N slices takes N ticks longer than it needs (ADR-0497). A message
 * to itself waits for nothing but the messages ahead of it. Messages run ahead of timers,
 * though, so a slicer that did nothing else would hold every timer until its job was done:
 * once `TIMER_TURN_EVERY_MS` have passed since a timer turn came round, a yield waits for the
 * timers too, so none is held longer than that and a tick. A yield settles in the order it was
 * asked for among the yields that go through messages.
 *
 * @returns A promise that settles with nothing and never rejects.
 */
export function yieldToEventLoop(): Promise<void> {
  const now = performance.now();
  timersServedAt ??= now;
  if (now - timersServedAt >= TIMER_TURN_EVERY_MS) {
    return nextTimerTurn().then(() => {
      timersServedAt = performance.now();
    });
  }
  return new Promise((resolve) => {
    // A channel of its own for each yield, closed when it settles, so none is left holding the
    // thread open.
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
