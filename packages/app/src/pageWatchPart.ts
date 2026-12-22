/**
 * @module
 * The page's watchdog (#1275, ADR-0324), carried by the page's second script so the first does not
 * carry it; the first script's `pageWatch.ts` catches what nothing handled from its first
 * line, holds it until this part is in hand, and hands it over. Here each error becomes an
 * error's wire form with one of three codes, goes to the host, which owns the crash log and the
 * window, and the host's answer is acted on:
 *
 * - `region.failed`: the region shows its card with Try again (`retry`); the same region failing
 *   3 times in 30 seconds is the page failing;
 * - `page.unhandled`: the page runs on (`none`); 5 within 10 seconds is the page failing;
 * - `page.failed`: the host reloads the page with its state (`reload-page`), or, after three
 *   reloads in a minute, stops (`stopped`) and the page shows the crash screen.
 *
 * It beats to the host every second, writing the view a reload opens with first (`pageKeepPart.ts`),
 * and says when the page is leaving. Without a host (Storybook, a test) nothing is sent: a failing
 * page shows the crash screen. It imports no error registry and no validation: the host reads the
 * wire form through the registry's own schema, and the page reads the view back in its first
 * script, through its schema.
 *
 * ```mermaid
 * flowchart LR
 *   THROW["error, rejection, a region's boundary"] --> COUNT{"too many, too fast?"}
 *   COUNT -->|"no"| SEND["report: the wire form"]
 *   COUNT -->|"yes"| FAILED["page.failed"] --> SEND
 *   SEND --> HOST["host: by the code's recovery"]
 *   HOST -->|"stopped"| SCREEN["stopped: the crash screen"]
 *   BEAT["beat every second"] --> HOST
 *   HOST -->|"recovered"| BANNER["recovered: the banner"]
 * ```
 */
import {
  PAGE_BEAT_MS,
  PAGE_WATCH_ACTIONS,
  type PageReportCode,
  type PageWatchAction,
} from "@notorious/protocol/pageWatch";
import type { BoundFunction } from "./pageBindings.ts";
import type { KeptView } from "./pageKeep.ts";
import type { KeptScreen } from "./pageKeepScreen.ts";
import {
  type ChromeStore,
  keepView,
  type KeptStore,
  type NavigationStore,
  openPanel,
  openScreen,
  peekView,
  screenOf,
  type ShownStore,
  takeView,
  viewOf,
} from "./pageKeepPart.ts";

/**
 * Errors nothing handled that make the page a failing one when they come this many ...
 */
export const UNHANDLED_BURST = 5;

/**
 * ... within this many milliseconds.
 */
export const UNHANDLED_BURST_MS = 10_000;

/**
 * Failures of one region that make the page a failing one when they come this many ...
 */
export const REGION_REPEATS = 3;

/**
 * ... within this many milliseconds.
 */
export const REGION_REPEATS_MS = 30_000;

/**
 * A failure the first script held before the watchdog was in hand: its code, what was thrown and
 * the region.
 */
export type HeldFailure = readonly [PageReportCode, unknown, string];

/**
 * Where the watch listens for the page leaving: the window, or a stand-in in tests.
 */
export interface WatchScope {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  readonly document: { readonly visibilityState: string };
}

/**
 * What the watch is started with: the host's bound function (none outside the app), the window,
 * the app store (the board shown, and where the page stopping is told: the crash screen) and the
 * board store the view is kept from, where it is kept and the first
 * script's reader of it, the failures held so far (taken, oldest first), and the clock.
 */
export interface WatchOptions {
  readonly send: BoundFunction | undefined;
  readonly scope: WatchScope;
  readonly app: AppStore;
  readonly chrome: ChromeStore;
  readonly keep: KeptStore | null;
  readonly readKept: (value: unknown, board: string, now: number) => KeptView | null;
  readonly screen?: ScreenOptions | undefined;
  readonly held?: HeldFailure[] | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * What keeps the screen shown while no board is: the navigation state it is read from and opened
 * through (the app store), where it is kept, and the first script's reader of it.
 */
export interface ScreenOptions {
  readonly navigation: NavigationStore;
  readonly homeScroll: () => number;
  readonly keep: KeptStore | null;
  readonly readKept: (value: unknown, now: number) => KeptScreen | null;
}

/**
 * The app store, by its shape: the board shown, and the crash screen it is told of.
 */
export interface AppStore {
  getState(): ReturnType<ShownStore["getState"]> & { fail(message: string): void };
}

/**
 * Whether this load of the page follows a reload the host made to recover it, for the banner
 * (`RecoveredNotice`), with the way to follow and to set it.
 */
export const RECOVERED = (() => {
  let value = false;
  const listeners = new Set<() => void>();
  return {
    get: (): boolean => value,
    follow: (listener: () => void): () => void => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: boolean): void => {
      value = next;
      for (const listener of [...listeners]) listener();
    },
  };
})();

/**
 * The watch as the page holds it.
 */
export interface PageWatch {
  report(code: PageReportCode, thrown: unknown, region?: string): Promise<PageWatchAction>;
  beat(visible: boolean): void;
  /**
   * The selection a reload of `board` opens with, its panel opened; null for none.
   */
  restore(board: string): readonly string[] | null;
  /**
   * Opens the screen a reload kept while no board was shown: Settings at its section, or Home
   * scrolled; nothing for none, or once something else is shown.
   */
  restoreScreen(): void;
  /**
   * Stops beating and listening.
   */
  stop(): void;
}

/**
 * The name, message and stack of anything thrown, read without trusting it.
 */
function described(thrown: unknown): { name: string; message: string; stack: string } {
  try {
    if (thrown instanceof Error) {
      const name = /^[A-Z][A-Za-z0-9]{0,63}$/.test(thrown.name) ? thrown.name : "Error";
      return { name, message: String(thrown.message), stack: String(thrown.stack ?? "") };
    }
    return { name: "Error", message: String(thrown), stack: "" };
  } catch (unreadable) {
    // A value whose getters or toString throw is described by nothing it says, only by what
    // kind of value it and its failure are. Never reported: this is the watchdog.
    const message = `a thrown ${typeof thrown}, unreadable (${typeof unreadable})`;
    return { name: "Error", message, stack: "" };
  }
}

/**
 * `value` cut to `max` characters, never leaving half of a character.
 */
function cut(value: string, max: number): string {
  return value.slice(0, max).toWellFormed();
}

/**
 * What was thrown as the wire form of an error with `code`, from `region` when one is named
 * (a short ASCII id, safe for the log). The message and stack are cut to the wire form's limits.
 */
export function pageWire(code: PageReportCode, thrown: unknown, region = ""): object {
  const { name, message, stack } = described(thrown);
  const id = /^[a-z][a-z0-9-]{0,63}$/.test(region) ? region : "";
  return {
    kind: "notorious.error",
    name,
    code,
    part: code === "region.failed" ? "region" : "page",
    message: cut(message === "" ? `${name} was thrown` : message, 2_000),
    ...(stack === "" ? {} : { stack: cut(stack, 8_000) }),
    ...(id === "" ? {} : { context: { region: id } }),
  };
}

/**
 * A field of an answer from the host, or undefined.
 */
function field(answer: unknown, name: string): unknown {
  return typeof answer === "object" && answer !== null ? Reflect.get(answer, name) : undefined;
}

/**
 * What the page does without an answer from the host: a failing page stops on the crash screen,
 * a region shows its card, and anything else runs on.
 */
function unanswered(code: PageReportCode): PageWatchAction {
  return code === "page.failed" ? "stopped" : code === "region.failed" ? "retry" : "none";
}

/**
 * Times within `span` of `now`, `now` added.
 */
function within(times: readonly number[], now: number, span: number): number[] {
  return [...times, now].filter((at) => now - at < span);
}

/**
 * Starts the watch: it beats at once and every second after, and says when the page leaves.
 */
export function startPageWatch(options: WatchOptions): PageWatch {
  return new Watch(options);
}

/**
 * The watch.
 */
class Watch implements PageWatch {
  readonly #options: WatchOptions;
  readonly #now: () => number;
  #stopped = false;
  #unhandled: number[] = [];
  readonly #regions = new Map<string, number[]>();
  readonly #stop: () => void;
  // The screen the last page kept, read before the first beat writes over it, and whether it has
  // been opened: until it has, the beats keep nothing of the screen.
  readonly #keptScreen: KeptScreen | null;
  #screenOpened = false;

  constructor(options: WatchOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    const screen = options.screen;
    this.#keptScreen = screen?.readKept(peekView(screen.keep), this.#now()) ?? null;
    const { scope } = options;
    const leaving = () => void this.#send({ kind: "leaving" });
    scope.addEventListener("pagehide", leaving);
    const beat = () => this.beat(scope.document.visibilityState === "visible");
    const timer = setInterval(beat, PAGE_BEAT_MS);
    beat();
    this.#stop = () => {
      clearInterval(timer);
      scope.removeEventListener("pagehide", leaving);
    };
    // What the first script held while this part was on its way, oldest first.
    for (const [code, thrown, region] of options.held?.splice(0) ?? []) {
      void this.report(code, thrown, region);
    }
  }

  async report(code: PageReportCode, thrown: unknown, region = ""): Promise<PageWatchAction> {
    const sent = this.#escalated(code, region);
    const answer = await this.#send({ kind: "report", error: pageWire(sent, thrown, region) });
    const told = field(answer, "did");
    const did = PAGE_WATCH_ACTIONS.find((action) => action === told) ?? unanswered(sent);
    if (did === "stopped") this.#stopping(described(thrown).message);
    return did;
  }

  beat(visible: boolean): void {
    this.#keep();
    void this.#send({ kind: "beat", visible }).then((answer) => {
      if (field(answer, "recovered") === true) RECOVERED.set(true);
      if (field(answer, "stopped") === true) this.#stopping("");
    });
  }

  restore(board: string): readonly string[] | null {
    const view = this.#options.readKept(takeView(this.#options.keep), board, this.#now());
    if (view === null) return null;
    openPanel(this.#options.chrome, view.panel);
    return view.selection;
  }

  restoreScreen(): void {
    const screen = this.#options.screen;
    if (screen === undefined || this.#screenOpened) return;
    this.#screenOpened = true;
    if (this.#keptScreen !== null) openScreen(screen.navigation, this.#keptScreen);
  }

  stop(): void {
    this.#stop();
  }

  /**
   * Sends `message` to the host and answers its answer, or null without a host or an answer.
   */
  #send(message: object): Promise<unknown> {
    const send = this.#options.send;
    if (send === undefined) return Promise.resolve(null);
    return Promise.resolve()
      .then(() => send(message))
      // A host that cannot answer (the window closing, its handler failing) answers nothing the
      // page reads, so the page does what it does with no answer; the failure is kept with it.
      // It is never reported: this is the watchdog.
      .catch((unanswered: unknown) => ({ unanswered }));
  }

  /**
   * Writes the view a reload opens with.
   */
  #keep(): void {
    const { app, chrome, keep } = this.#options;
    keepView(keep, viewOf(app, chrome), this.#now());
    const screen = this.#options.screen;
    if (screen !== undefined && this.#screenOpened) {
      keepView(screen.keep, screenOf(screen.navigation, screen.homeScroll), this.#now());
    }
  }

  /**
   * `code`, or `page.failed` when this failure makes too many too fast.
   */
  #escalated(code: PageReportCode, region: string): PageReportCode {
    const now = this.#now();
    if (code === "page.unhandled") {
      this.#unhandled = within(this.#unhandled, now, UNHANDLED_BURST_MS);
      return this.#unhandled.length >= UNHANDLED_BURST ? "page.failed" : code;
    }
    if (code !== "region.failed") return code;
    const times = within(this.#regions.get(region) ?? [], now, REGION_REPEATS_MS);
    // One list per region the page names: a few dozen at most.
    this.#regions.set(region, times);
    return times.length >= REGION_REPEATS ? "page.failed" : code;
  }

  /**
   * Shows the crash screen, once.
   */
  #stopping(message: string): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#options.app.getState().fail(message);
  }
}
