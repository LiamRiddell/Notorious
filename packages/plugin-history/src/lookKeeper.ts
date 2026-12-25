/**
 * @module
 * Tells the core that a person is at an open board (ADR-0719), so the core can keep the mark of
 * where they last looked. The keeper only reports signs of a person (the board opened, a pointer or
 * key was used in its window, the board was left); the core decides what each one does to the mark.
 *
 * It listens to the whole window, since work in a panel beside the board is being at the board too.
 * It has no timer: one could run as a lid opens, before anybody is there, and call that a look.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Window
 *   participant Keeper
 *   participant Core
 *   Keeper->>Core: open, once the board is loaded
 *   Window->>Keeper: input, any number of times
 *   Keeper->>Core: input, at most every 30 s
 *   Window->>Keeper: the page goes, or the board closes
 *   Keeper->>Core: leave
 * ```
 */
import {
  type BoardPart,
  type BoardPartHost,
  pagePluginIsOn,
  unlessCoreFailed,
} from "@notorious/app/plugin";
import { LOOK_SINCE, type LookSign } from "@notorious/protocol";

/**
 * The shortest time between two reports of input, in milliseconds.
 */
export const LOOK_SEND_MS = 30_000;

/**
 * The window events that only a person at the board makes.
 */
const INPUT_EVENTS = ["pointermove", "pointerdown", "wheel", "keydown"] as const;

/**
 * Heard before anything on the page can stop the event, and never holding up a scroll.
 */
const LISTENING = { capture: true, passive: true } as const;

/**
 * What the keeper reads of the page it runs on, given by a test in place of the window.
 */
export interface LookPage {
  /**
   * Where the window's input is heard.
   */
  readonly window: EventTarget;
  /**
   * The time in milliseconds, on a clock that goes on while the computer sleeps.
   */
  now(): number;
  /**
   * Whether the history plugin is on, so the core has the command.
   */
  isOn(): boolean;
}

/**
 * The page the app runs on.
 */
const THIS_PAGE: LookPage = {
  window: globalThis,
  now: () => Date.now(),
  isOn: () => pagePluginIsOn("history"),
};

/**
 * One open board's reports of the person at it.
 */
export class LookKeeper implements BoardPart {
  readonly #host: Pick<BoardPartHost, "board" | "request">;
  readonly #page: LookPage;
  #opened = false;
  #there = false;
  #sentAt = Number.NEGATIVE_INFINITY;

  constructor(host: Pick<BoardPartHost, "board" | "request">, page: LookPage = THIS_PAGE) {
    this.#host = host;
    this.#page = page;
    for (const name of INPUT_EVENTS) page.window.addEventListener(name, this.#input, LISTENING);
    page.window.addEventListener("pagehide", this.#leave);
  }

  /**
   * Reports the board as opened, the first time only: a later snapshot is a fresh copy of a board
   * the person already had open.
   */
  loaded(): void {
    if (this.#opened) return;
    this.#opened = true;
    this.#report("open", this.#page.now());
  }

  /**
   * Reports the board as left and stops listening.
   */
  close(): void {
    for (const name of INPUT_EVENTS) {
      this.#page.window.removeEventListener(name, this.#input, LISTENING);
    }
    this.#page.window.removeEventListener("pagehide", this.#leave);
    this.#leave();
  }

  /**
   * Runs for every pointer move, so it does no more than compare two times until a report is due.
   * A clock set back makes one due at once.
   */
  readonly #input = (): void => {
    if (!this.#opened) return;
    const now = this.#page.now();
    const since = now - this.#sentAt;
    if (since >= 0 && since < LOOK_SEND_MS) return;
    this.#report("input", now);
  };

  readonly #leave = (): void => {
    if (!this.#there) return;
    this.#there = false;
    this.#send("leave");
  };

  #report(sign: LookSign, now: number): void {
    this.#sentAt = now;
    if (!this.#page.isOn()) return;
    this.#there = true;
    this.#send(sign);
  }

  /**
   * Sends one sign. One that fails is let go: the core keeps the older mark, which may list a
   * change twice and hides none, and the next sign tries again.
   */
  #send(sign: LookSign): void {
    if (!this.#page.isOn()) return;
    this.#host.request?.("app.history.look", { board: this.#host.board(), sign }, LOOK_SINCE)
      .catch((error) => unlessCoreFailed(error, undefined));
  }
}

/**
 * The history plugin's part of one open board.
 */
export function historyBoardPart(host: BoardPartHost): BoardPart {
  return new LookKeeper(host);
}
