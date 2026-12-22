/**
 * @module
 * How far a board's load has come and whether to say so (#160, ADR-0253). A board that finishes
 * loading within `PILL_DELAY_MS` never shows the "Loading" pill; a slower one shows it, with the
 * blocks loaded out of the total, until the last block is on the board; a load that fails shows
 * the error at once, with Retry. The clock is passed in, so tests drive time by hand.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Idle
 *   Idle --> Loading: begin(total)
 *   Loading --> Loading: advance(loaded), the pill shows after 300 ms
 *   Loading --> Idle: finish, or loaded reaches the total
 *   Loading --> Failed: fail(message)
 *   Failed --> Loading: begin(total), Retry
 * ```
 */

/**
 * How long a load runs before the pill appears.
 */
export const PILL_DELAY_MS = 300;

/**
 * What the pill is told: nothing to show, the progress, or a failure.
 */
export type LoadView =
  | { readonly phase: "idle" }
  | {
    readonly phase: "loading";
    readonly loaded: number;
    readonly total: number;
  }
  | { readonly phase: "failed"; readonly message: string };

/**
 * The idle view, shared.
 */
export const IDLE: LoadView = Object.freeze({ phase: "idle" });

/**
 * The time and timers a load reads, so a test can hold them.
 */
export interface LoadClock {
  now(): number;
  /**
   * Runs `run` after `ms` and answers how to cancel it.
   */
  after(run: () => void, ms: number): () => void;
}

/**
 * The longest message a failure keeps: it is shown in a pill.
 */
export const MAX_FAILURE_LENGTH = 200;

/**
 * Keeps a count to a whole number from 0 to `limit`; anything that is not a number is 0.
 */
function whole(count: number, limit: number): number {
  if (!Number.isFinite(count)) return 0;
  return Math.min(limit, Math.max(0, Math.floor(count)));
}

/**
 * One load's progress. `view` is what to show now; `onChange` hears of each change to it.
 */
export class LoadProgress {
  readonly #clock: LoadClock;
  readonly #onChange: (view: LoadView) => void;
  #view: LoadView = IDLE;
  #loaded = 0;
  #total = 0;
  #started = 0;
  #loading = false;
  #cancel: (() => void) | null = null;

  constructor(clock: LoadClock, onChange: (view: LoadView) => void) {
    this.#clock = clock;
    this.#onChange = onChange;
  }

  /**
   * What the pill shows now.
   */
  get view(): LoadView {
    return this.#view;
  }

  /**
   * A load of `total` blocks starts. A load with nothing to wait for, and one that is already over,
   * shows nothing. Starting again, after a failure or over a load that was under way, starts over.
   */
  begin(total: number): void {
    this.#stop();
    this.#total = whole(total, Number.MAX_SAFE_INTEGER);
    this.#loaded = 0;
    this.#started = this.#clock.now();
    this.#loading = true;
    this.#set(IDLE);
    if (this.#total === 0) {
      this.finish();
      return;
    }
    this.#cancel = this.#clock.after(() => this.#reveal(), PILL_DELAY_MS);
  }

  /**
   * `loaded` of the blocks are on the board now. Reaching the total ends the load.
   */
  advance(loaded: number): void {
    if (!this.#loading) return;
    this.#loaded = Math.max(this.#loaded, whole(loaded, this.#total));
    if (this.#loaded >= this.#total) {
      this.finish();
      return;
    }
    if (this.#view.phase === "loading") this.#set(this.#loadingView());
  }

  /**
   * The load is over: the pill goes.
   */
  finish(): void {
    this.#stop();
    this.#loading = false;
    this.#set(IDLE);
  }

  /**
   * The load failed: the pill says so, and offers Retry, at once.
   */
  fail(message: string): void {
    this.#stop();
    this.#loading = false;
    this.#set({
      phase: "failed",
      message: message.trim().slice(0, MAX_FAILURE_LENGTH) || "The board could not be opened.",
    });
  }

  #reveal(): void {
    this.#cancel = null;
    if (!this.#loading || this.#clock.now() - this.#started < PILL_DELAY_MS) return;
    this.#set(this.#loadingView());
  }

  #loadingView(): LoadView {
    return { phase: "loading", loaded: this.#loaded, total: this.#total };
  }

  #stop(): void {
    this.#cancel?.();
    this.#cancel = null;
  }

  #set(view: LoadView): void {
    const before = this.#view;
    this.#view = view;
    const same = before.phase === view.phase &&
      (view.phase !== "loading" || (before.phase === "loading" && before.loaded === view.loaded &&
        before.total === view.total)) &&
      (view.phase !== "failed" || (before.phase === "failed" && before.message === view.message));
    if (!same) this.#onChange(view);
  }
}
