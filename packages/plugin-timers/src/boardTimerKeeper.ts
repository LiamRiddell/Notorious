/**
 * @module
 * Keeps a board's timers for its controller (#993, ADR-0240): the person's own, changed by the
 * `app.timer.*` commands and sent with their presence, and the ones other people's presence
 * brings. Each change to the person's own timer sends presence at once, and a running one sends
 * it again every TIMER_RESEND_MS until it ends, so someone who joins late hears a time left that
 * is at most a second old. Whenever the timer the board shows changes, the chrome is told; the
 * card counts down on its own, so nothing here ticks for drawing.
 */
import type { PresenceTimer } from "@notorious/protocol";
import {
  type BoardTimer,
  changeTimer,
  HeardTimers,
  sameShown,
  type ShownTimer,
  shownTimer,
  TIMER_RESEND_MS,
  type TimerChange,
  timerEnded,
  toPresence,
} from "./boardTimer.ts";
import type { PresenceEntry } from "@notorious/app/plugin";

/**
 * What the keeper needs from the board around it.
 */
export interface TimerKeeperHost {
  /**
   * This page's clock, in milliseconds; only differences between its readings matter.
   */
  now(): number;
  /**
   * Sends the person's presence, which reads `presence()` for the timer.
   */
  send(): void;
  /**
   * The timer the board shows now, or null.
   */
  show(shown: ShownTimer | null): void;
  /**
   * Who the person is on the board, as presence names them.
   */
  self(): { readonly session: string; readonly name: string };
  /**
   * Runs `tick` every `ms` until the returned function is called; setInterval when left out.
   */
  every?(ms: number, tick: () => void): () => void;
}

/**
 * setInterval, stopped by the function it returns.
 */
function everyInterval(ms: number, tick: () => void): () => void {
  const handle = setInterval(tick, ms);
  return () => clearInterval(handle);
}

/**
 * A board's own timer and the ones heard from others.
 */
export class BoardTimerKeeper {
  readonly #host: TimerKeeperHost;
  readonly #heard = new HeardTimers();
  #own: BoardTimer | null = null;
  #shown: ShownTimer | null = null;
  #stopResend: (() => void) | null = null;

  constructor(host: TimerKeeperHost) {
    this.#host = host;
  }

  /**
   * Applies `change` to the person's own timer and sends it; false when it acts on a timer the
   * person does not have (a start always acts).
   */
  change(change: TimerChange): boolean {
    if (change.kind !== "start" && this.#own === null) return false;
    this.#own = changeTimer(this.#own, change, this.#host.now());
    this.#resend();
    this.#host.send();
    this.#tell();
    return true;
  }

  /**
   * Reads everyone else's presence as it arrives.
   */
  hear(others: readonly PresenceEntry[]): void {
    if (this.#heard.hear(others, this.#host.now())) this.#tell();
  }

  /**
   * The person's own timer as their presence carries it now, or undefined while they run none.
   */
  presence(): PresenceTimer | undefined {
    return this.#own === null ? undefined : toPresence(this.#own, this.#host.now());
  }

  /**
   * The person's own timer, or null.
   */
  get own(): BoardTimer | null {
    return this.#own;
  }

  /**
   * The timer the board shows now, or null.
   */
  get shown(): ShownTimer | null {
    return this.#shown;
  }

  /**
   * Stops sending; the board is closing.
   */
  close(): void {
    this.#stopResend?.();
    this.#stopResend = null;
    this.#heard.clear();
  }

  /**
   * Starts or stops sending the person's timer again each second: only while it runs.
   */
  #resend(): void {
    const own = this.#own;
    const running = own !== null && !own.paused && !timerEnded(own, this.#host.now());
    if (!running) {
      this.#stopResend?.();
      this.#stopResend = null;
      return;
    }
    if (this.#stopResend !== null) return;
    const every = this.#host.every ?? everyInterval;
    this.#stopResend = every(TIMER_RESEND_MS, () => {
      this.#host.send();
      // The send after the end carries 0 left; nothing more is sent until it changes.
      const timer = this.#own;
      if (timer === null || timer.paused || timerEnded(timer, this.#host.now())) {
        this.#stopResend?.();
        this.#stopResend = null;
      }
    });
  }

  /**
   * Tells the chrome the timer shown, when it is not what it was told last.
   */
  #tell(): void {
    const next = shownTimer(this.#own, this.#host.self(), this.#heard.timers);
    if (sameShown(next, this.#shown)) return;
    this.#shown = next;
    this.#host.show(next);
  }
}
