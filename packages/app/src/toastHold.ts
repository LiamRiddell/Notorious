/**
 * @module
 * How long a toast stays (design specification §4.10.1, #1714): `duration-toast-hold` (7000 ms)
 * for one with no action, twice that for one with an action, and the clock stopped while the
 * pointer is over the stack or the keyboard is in it, so a toast being read or reached for never
 * goes. Every toast's timer is a `HeldTimer` that the stack pauses and resumes as one.
 *
 * ```mermaid
 * flowchart LR
 *   SHOW["A toast shows"] --> TIMER["HeldTimer: hold, or twice with an action"]
 *   STACK["Pointer over or focus in the stack"] -->|"pause"| TIMER
 *   STACK -->|"leave"| TIMER
 *   TIMER -->|"runs out"| GONE["The toast's owner clears it"]
 * ```
 */
import { useEffect, useRef } from "react";
import { DURATION } from "@notorious/ui/motion";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * How long a toast stays, in milliseconds: twice as long when it offers an action.
 */
export function holdFor(withAction: boolean): number {
  const hold = DURATION["duration-toast-hold"];
  return withAction ? hold * 2 : hold;
}

/**
 * The clock a timer reads and sets, the page's or a test's.
 */
export interface HoldClock {
  readonly now: () => number;
  readonly later: (run: () => void, milliseconds: number) => () => void;
}

/**
 * The page's clock.
 */
export const PAGE_CLOCK: HoldClock = {
  now: () => performance.now(),
  later: (run, milliseconds) => {
    const timer = setTimeout(run, milliseconds);
    return () => clearTimeout(timer);
  },
};

/**
 * A timer that can stop and go on, keeping the time it has left.
 */
export class HeldTimer {
  #left: number;
  #started = 0;
  #cancel: (() => void) | null = null;
  #done = false;
  readonly #run: () => void;
  readonly #clock: HoldClock;

  /**
   * A timer of `milliseconds` that runs `run` once, started at once unless `paused`.
   */
  constructor(
    milliseconds: number,
    run: () => void,
    paused: boolean,
    clock: HoldClock = PAGE_CLOCK,
  ) {
    this.#left = Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : 0;
    this.#run = run;
    this.#clock = clock;
    if (!paused) this.resume();
  }

  /**
   * Stops the clock, keeping the time left.
   */
  pause(): void {
    if (this.#cancel === null) return;
    this.#cancel();
    this.#cancel = null;
    this.#left = Math.max(0, this.#left - (this.#clock.now() - this.#started));
  }

  /**
   * Starts the clock again for the time left.
   */
  resume(): void {
    if (this.#done || this.#cancel !== null) return;
    this.#started = this.#clock.now();
    this.#cancel = this.#clock.later(() => {
      this.#cancel = null;
      this.#done = true;
      this.#run();
    }, this.#left);
  }

  /**
   * Stops the timer for good.
   */
  cancel(): void {
    this.#done = true;
    this.#cancel?.();
    this.#cancel = null;
  }

  /**
   * The time left, in milliseconds.
   */
  left(): number {
    return this.#cancel === null
      ? this.#left
      : Math.max(0, this.#left - (this.#clock.now() - this.#started));
  }
}

/**
 * Whether the stack is held (pointer over it, keyboard in it), and the timers that wait on it.
 */
const STACK = { held: false, timers: new Set<HeldTimer>() };

/**
 * Whether the stack is held now: the pointer is over it or the keyboard is in it. Exported for the
 * story harness and the stack's own watchers, which read the hold without changing it.
 */
export function stackIsHeld(): boolean {
  return STACK.held;
}

/**
 * Holds or lets go the whole stack: every toast's timer stops or goes on.
 */
export function holdStack(held: boolean): void {
  if (STACK.held === held) return;
  STACK.held = held;
  for (const timer of STACK.timers) {
    if (held) timer.pause();
    else timer.resume();
  }
}

/**
 * Starts one toast's hold: `clear` runs after the hold (twice with an action), the clock stopped
 * while the stack is held, or never when the toast is not `shown`. Returns what to call when the
 * toast goes or its words change, which stops the timer; a restart is a new hold from its full
 * length. Exported so a test can run it on a hand-driven clock.
 */
export function startToastHold(
  shown: boolean,
  withAction: boolean,
  clear: () => void,
  clock: HoldClock = PAGE_CLOCK,
): (() => void) | undefined {
  if (!shown) return undefined;
  const timer = new HeldTimer(holdFor(withAction), clear, STACK.held, clock);
  STACK.timers.add(timer);
  return () => {
    timer.cancel();
    STACK.timers.delete(timer);
  };
}

/**
 * Clears a toast after its hold while `shown`, the clock stopped while the stack is held. `key`
 * starts the hold again when the toast's words change.
 */
export function useToastHold(
  shown: boolean,
  withAction: boolean,
  clear: () => void,
  key: unknown = null,
): void {
  const latest = useRef(clear);
  latest.current = clear;
  useEffect(
    () => startToastHold(shown, withAction, () => latest.current()),
    [shown, withAction, key],
  );
}

/**
 * The board's message, notice and refusal toasts: each stays its hold, twice that while it offers
 * an action (a message's own action, or Undo after a notice), held while the stack is.
 */
export function useBoardToastHold(): void {
  const message = useBoardStore((state) => state.message);
  const notice = useBoardStore((state) => state.notice);
  const refusal = useBoardStore((state) => state.refusal);
  const withAction = useBoardStore((state) =>
    state.messageAction !== null || (state.notice !== null && state.undo > 0)
  );
  useToastHold(message !== null || notice !== null || refusal !== null, withAction, () => {
    const board = useBoardStore.getState();
    board.say(null);
    board.notify(null);
    board.refuse(null);
  }, [message, notice, refusal?.title].join("|"));
}
