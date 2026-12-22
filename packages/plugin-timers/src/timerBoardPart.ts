/**
 * @module
 * The timers plugin's part of one open board (ADR-0364): the board's timer keeper (#993,
 * ADR-0240), fed with everyone else's presence by the board and read for the person's own when
 * their presence is sent, and the shown timer it tells the card about. The board makes one as it
 * opens and closes it with the board.
 */
import type {
  BoardPart,
  BoardPartHost,
  PluginPresence,
  PresenceEntry,
} from "@notorious/app/plugin";
import { type BoardTimer, timeLeft, type TimerChange, timerWords } from "./boardTimer.ts";
import { BoardTimerKeeper } from "./boardTimerKeeper.ts";
import { SHOWN_TIMER, type ShownTimerStore } from "./timerShown.ts";
import { translate } from "./timerWords.ts";

/**
 * One board's timers, as the timers plugin keeps them.
 */
export class TimerBoardPart implements BoardPart {
  readonly #keeper: BoardTimerKeeper;
  readonly #shown: ShownTimerStore;
  readonly #host: BoardPartHost;

  constructor(host: BoardPartHost, shown: ShownTimerStore = SHOWN_TIMER) {
    this.#shown = shown;
    this.#host = host;
    this.#keeper = new BoardTimerKeeper({
      now: () => host.now(),
      send: () => host.send(),
      show: (timer) => this.#shown.set(this, timer),
      self: () => host.self(),
    });
  }

  /**
   * Starts, pauses, resumes, extends or stops the person's own timer, which their presence
   * carries to everyone on the board; false when the change acts on a timer they do not have.
   */
  change(change: TimerChange): boolean {
    return this.#keeper.change(change);
  }

  /**
   * The person's own timer, or null while they run none: what the timer commands can act on, so
   * Pause, Resume, Add a minute and Stop are offered only when they apply (parity pass 8).
   */
  get own(): BoardTimer | null {
    return this.#keeper.own;
  }

  /**
   * Says the timer shown in the board's live region (`app.timer.read`, #1908): the time left in
   * words, whether it is paused and whose it is, or that there is none. Changes nothing.
   */
  readAloud(): void {
    const shown = this.#keeper.shown;
    if (shown === null) return this.#host.announce?.(translate("tmr.none"));
    const left = timerWords(timeLeft(shown.timer, this.#host.now()));
    this.#host.announce?.(translate("tmr.read", {
      words: left,
      paused: shown.timer.paused ? "yes" : "no",
      own: shown.own ? "yes" : "no",
      name: shown.name.trim() || translate("u.someoneLower"),
    }));
  }

  /**
   * The person's own timer as their presence carries it, or nothing while they run none.
   */
  presence(): PluginPresence {
    const timer = this.#keeper.presence();
    return timer === undefined ? {} : { timer };
  }

  /**
   * Reads everyone else's presence for the timers it carries.
   */
  hear(others: readonly PresenceEntry[]): void {
    this.#keeper.hear(others);
  }

  /**
   * The board is closing: no more sends, nothing heard kept, and its timer no longer shown.
   */
  close(): void {
    this.#keeper.close();
    this.#shown.clear(this);
  }
}

/**
 * Makes the timers plugin's part for one open board.
 */
export function timerBoardPart(host: BoardPartHost): TimerBoardPart {
  return new TimerBoardPart(host);
}
