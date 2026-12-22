/**
 * @module
 * When the chat's chips are allowed to change (agent chat step 5, section 8.4): once the selection
 * has settled, never during a drag, a lasso, a pan or a zoom, and at most once per `duration-base`.
 * `createSettler` coalesces any number of change notices into one run: while a pointer is down the
 * run waits for it to go up, then it waits one beat so a key repeat or a second click folds in.
 * It owns no DOM; the caller says whether a pointer is down and when it goes up, and hands in the
 * timers, so the rule is tested without a clock.
 */

/**
 * The timers a settler uses, as the page's own.
 */
export interface SettleTimers {
  readonly set: (run: () => void, milliseconds: number) => unknown;
  readonly clear: (handle: unknown) => void;
}

/**
 * A settler: ask for a run with `schedule`, tell it the pointer's state with `pointer`, and let it
 * go with `stop`, after which it never runs.
 */
export interface Settler {
  schedule(): void;
  pointer(down: boolean): void;
  stop(): void;
}

/**
 * Makes a settler that calls `run` once per settled change, `delay` milliseconds after the last
 * notice and not while a pointer is down.
 */
export function createSettler(
  run: () => void,
  delay: number,
  timers: SettleTimers,
): Settler {
  // At most one timer is armed; `pending` remembers a notice that came while a pointer was down.
  let handle: unknown = null;
  let down = false;
  let pending = false;
  let stopped = false;
  const fire = () => {
    handle = null;
    if (stopped || down || !pending) return;
    pending = false;
    run();
  };
  const arm = () => {
    if (handle !== null) timers.clear(handle);
    handle = timers.set(fire, delay);
  };
  return {
    schedule() {
      if (stopped) return;
      pending = true;
      if (!down) arm();
    },
    pointer(isDown: boolean) {
      down = isDown;
      if (!isDown && pending && !stopped) arm();
      if (isDown && handle !== null) {
        timers.clear(handle);
        handle = null;
      }
    },
    stop() {
      stopped = true;
      if (handle !== null) timers.clear(handle);
      handle = null;
    },
  };
}
