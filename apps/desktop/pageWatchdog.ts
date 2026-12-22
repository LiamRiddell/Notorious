/**
 * @module
 * The host's watchdog over each window's page (#1275, ADR-0324). The page beats every second
 * through the bound `notoriousWatch` and reports each error it caught; the host acts on the
 * error's recovery, read from the registry by its code (`fromWire`), never on
 * what the page claims:
 *
 * - `retry` (a region replaced by its card) and `none` (an error the page ran on after) are
 *   written to the crash log, and the page carries on;
 * - `reload-page` (the page can no longer run, or a shown page that has not beaten for 5
 *   seconds) reloads the window's page, which opens again with its vault, board, camera,
 *   selection and open panels, and says "Notorious recovered" once it beats;
 * - a fourth recovery reload within a minute is not made: the reloads stop, `page.looping` is
 *   written and the page, once it answers, shows the crash screen.
 *
 * The beat watch starts with the page's first beat, and waits again while a page it reloaded loads.
 * A page that never loads would never beat, so a second watch runs from the moment the window is
 * told to load (and from each reload): a page that has neither loaded nor beaten within
 * `PAGE_FIRST_LOAD_MS` is loaded again, at most `PAGE_FIRST_LOAD_TRIES` times in all and within
 * the reload limit above; after the last try the window shows a plain notice, with Try again,
 * instead of staying blank (ADR-0664). A page that has loaded and not beaten gets `PAGE_HIDDEN_SILENT_MS` for its
 * first beat, since a window kept hidden slows its timers. A page that is slow but loading is
 * never loaded again once its load or first beat arrives.
 * A page whose last beat said it was hidden (a window in the tray, minimized) gets 3 minutes, not
 * 5 seconds: the webview slows a hidden page's timers to as little as once a minute, and that is
 * no hang, while a page that hung just before it was hidden is still reloaded in the end.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Loading: the window is told to load
 *   Loading --> Waiting: 45 s with no load or beat, load again (up to 3 tries)
 *   Loading --> Gaveup: the last try failed: page.not-loading, a notice
 *   Loading --> Watching: beat
 *   Waiting --> Watching: beat
 *   Watching --> Watching: beat
 *   Watching --> Waiting: leaving
 *   Watching --> Reloading: 5 s without a beat (3 min hidden), or page.failed
 *   Reloading --> Waiting: under 3 reloads in a minute
 *   Reloading --> Stopped: the fourth in a minute: page.looping
 *   Stopped --> Waiting: the person reloads (leaving)
 * ```
 */
import {
  PAGE_BEAT_MS,
  PAGE_FIRST_LOAD_MS,
  PAGE_FIRST_LOAD_TRIES,
  PAGE_HIDDEN_SILENT_MS,
  PAGE_RELOADS_PER_MINUTE,
  PAGE_REPORT_CODES,
  PAGE_SILENT_MS,
  type PageBeatAnswer,
  type PageReportAnswer,
  type PageWatchAction,
} from "@notorious/protocol/pageWatch";
import type { CrashAction } from "@notorious/protocol/crashLog";
import { boolean, check, literal, object, unknownValue, variant } from "@notorious/validation";
import { InvalidOperationError, NotoriousError, TimeoutError } from "@notorious/validation/errors";
import { fromWire, logError, logFailure } from "@notorious/validation/errorReports";
import { isBlankOrigin, scriptValue, type WindowNotice } from "@notorious/shell";
import { pageNotLoadingNotice } from "./pageNotLoadingNotice.ts";

/**
 * The span the reload count covers, in milliseconds.
 */
const MINUTE_MS = 60_000;

/**
 * Builds the schema of one message from the page: a beat, word that it is leaving, or a report
 * whose error is read as a wire form, through the error registry's own schema.
 */
function buildMessageSchema() {
  return variant("kind", [
    object({ kind: literal("beat"), visible: boolean() }),
    object({ kind: literal("leaving") }),
    object({ kind: literal("report"), error: unknownValue() }),
  ]);
}

/**
 * The message schema, built the first time a message is read.
 */
let messageSchema: ReturnType<typeof buildMessageSchema> | null = null;

/**
 * The schema of one message from the page.
 */
export function pageWatchMessageSchema(): ReturnType<typeof buildMessageSchema> {
  messageSchema ??= buildMessageSchema();
  return messageSchema;
}

/**
 * What the watchdog works with: how to reload the window's page, where a crash is written, and
 * the clock.
 */
export interface PageWatchdogOptions {
  readonly reload: () => void;
  /**
   * Told once the page was given up on, after its last try: the window shows its notice. Never
   * throws.
   */
  readonly giveUp?: () => void;
  /**
   * Writes a crash to the crash log with what the watchdog did; never throws.
   */
  readonly record?: (error: NotoriousError, did: CrashAction) => void;
  readonly now?: () => number;
}

/**
 * The watchdog of one window's page.
 */
export class PageWatchdog {
  readonly #options: PageWatchdogOptions;
  readonly #now: () => number;
  /**
   * When the page last beat, or null while the watch waits for a beat; and whether that beat
   * said it was shown.
   */
  #lastBeat: number | null = null;
  #visible = true;
  /**
   * When the recovery reloads of the last minute were made.
   */
  #reloads: number[] = [];
  /**
   * True from a recovery reload until the reloaded page is told it was recovered.
   */
  #recovered = false;
  #stopped = false;
  /**
   * When the window was told to load its page, or null once the page loaded or beat (or while the
   * watch is stopped); how long that load may take; and how many tries it has had.
   */
  #loadStart: number | null = null;
  #loadLimit = PAGE_FIRST_LOAD_MS;
  #loadTries = 0;

  constructor(options: PageWatchdogOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /**
   * True once the reloads stopped after three in a minute, until the person reloads.
   */
  get stopped(): boolean {
    return this.#stopped;
  }

  /**
   * The window was told to load its page: the first-load watch starts, with the first of its
   * tries.
   */
  expectLoad(): void {
    this.#startLoad();
    this.#loadTries = 1;
  }

  /**
   * The page's load event came. A page that loaded runs its script at once, so its first beat
   * is due; it is given `PAGE_HIDDEN_SILENT_MS` for it, as a hidden window slows its timers.
   */
  loaded(): void {
    // Only the first try's load counts: a late event of an earlier try must not stretch a later one.
    if (this.#loadStart === null || this.#stopped || this.#loadTries !== 1) return;
    this.#loadStart = this.#now();
    this.#loadLimit = PAGE_HIDDEN_SILENT_MS;
  }

  /**
   * Hears one message from the page, read through its schema: a beat answers whether the page
   * was recovered and whether the reloads stopped, a report what was done about it, and leaving
   * nothing. A message that does not read is refused with null.
   */
  hear(message: unknown): PageBeatAnswer | PageReportAnswer | null {
    const read = check(pageWatchMessageSchema(), message, "watch");
    if (!read.ok) return null;
    const value = read.value;
    if (value.kind === "leaving") {
      // A reload the page chose, the person's Reload on the crash screen among them, starts
      // over: the watch waits for the new page's first beat.
      this.#lastBeat = null;
      this.#stopped = false;
      this.#startLoad();
      this.#loadTries = 1;
      return null;
    }
    if (value.kind === "beat") return this.#beat(value.visible);
    return { did: this.#report(value.error) };
  }

  /**
   * Reloads a page that has not beaten for `PAGE_SILENT_MS`, or `PAGE_HIDDEN_SILENT_MS` when its
   * last beat said it was hidden. The timer calls it.
   */
  check(): void {
    const last = this.#lastBeat;
    if (this.#stopped) return;
    if (last === null) return this.#checkLoad();
    const silent = this.#now() - last;
    if (silent < (this.#visible ? PAGE_SILENT_MS : PAGE_HIDDEN_SILENT_MS)) return;
    const error = new TimeoutError({
      code: "page.silent",
      message: "the page stopped answering",
      context: { silentMs: Math.min(silent, 86_400_000), hidden: !this.#visible },
    });
    this.#act(error);
  }

  /**
   * Begins waiting for a page to load or beat, within `PAGE_FIRST_LOAD_MS`.
   */
  #startLoad(): void {
    this.#loadStart = this.#now();
    this.#loadLimit = PAGE_FIRST_LOAD_MS;
  }

  /**
   * Loads a page again that neither loaded nor beat within its limit, or gives up on it when it
   * has had its tries or the reloads in a minute are spent.
   */
  #checkLoad(): void {
    const start = this.#loadStart;
    if (start === null) return;
    const waited = this.#now() - start;
    if (waited < this.#loadLimit) return;
    const error = new TimeoutError({
      code: "page.first-load",
      message: "the page did not load or answer in time",
      context: { waitedMs: Math.min(waited, 86_400_000), tries: this.#loadTries },
    });
    if (this.#loadTries >= PAGE_FIRST_LOAD_TRIES) return this.#giveUp(error);
    this.#loadTries++;
    if (this.#act(error) === "stopped") this.#giveUpAfterStop();
  }

  /**
   * The reloads were spent by the time the page needed another try: `page.looping` is written
   * already, and the window shows its notice.
   */
  #giveUpAfterStop(): void {
    this.#loadStart = null;
    this.#options.giveUp?.();
  }

  /**
   * Stops loading the page after its last try: `page.not-loading` is written, with `error` as its
   * cause, and the window shows its notice.
   */
  #giveUp(error: NotoriousError): void {
    // Not stopped: the notice's Try again loads the page afresh, and its first beat watches it.
    this.#loadStart = null;
    const notLoading = new InvalidOperationError({
      code: "page.not-loading",
      message: `the page did not load in ${this.#loadTries} tries`,
      cause: error,
      context: { tries: this.#loadTries },
    });
    logError(notLoading);
    this.#options.record?.(notLoading, "stopped");
    this.#options.giveUp?.();
  }

  /**
   * Checks the page every beat until `stop` is called; answers `stop`.
   */
  watch(): () => void {
    const timer = setInterval(() => this.check(), PAGE_BEAT_MS);
    return () => clearInterval(timer);
  }

  /**
   * A beat: the page answers, shown or hidden.
   */
  #beat(visible: boolean): PageBeatAnswer {
    this.#lastBeat = this.#now();
    this.#loadStart = null;
    this.#loadTries = 0;
    this.#visible = visible;
    const answer = { recovered: this.#recovered, stopped: this.#stopped };
    this.#recovered = false;
    return answer;
  }

  /**
   * A report: the error read as a wire form from the page, refused when it is not one of the
   * codes a page may report, and acted on by its recovery.
   */
  #report(wire: unknown): PageWatchAction {
    const error = fromWire(wire, "page");
    if (!PAGE_REPORT_CODES.some((code) => code === error.code)) {
      // A forged or unreadable report is an honest no: logged, never a crash.
      logError(error);
      return "none";
    }
    return this.#act(error);
  }

  /**
   * Does what `error`'s recovery says, writes it to the crash log with what was done and logs
   * it, and answers what was done.
   */
  #act(error: NotoriousError): PageWatchAction {
    const did: PageWatchAction = error.recovery === "reload-page"
      ? this.#reload(error)
      : error.recovery === "retry"
      ? "retry"
      : "none";
    // Stopped, the crash is written once, as page.looping with this error as its cause.
    if (did === "stopped") return did;
    logError(error);
    this.#options.record?.(error, did);
    return did;
  }

  /**
   * Reloads the page unless it was reloaded `PAGE_RELOADS_PER_MINUTE` times in the last minute:
   * then the reloads stop and `page.looping` is written, with `error` as its cause.
   */
  #reload(error: NotoriousError): PageWatchAction {
    const now = this.#now();
    this.#reloads = this.#reloads.filter((time) => now - time < MINUTE_MS);
    if (this.#reloads.length >= PAGE_RELOADS_PER_MINUTE) {
      this.#stopped = true;
      this.#lastBeat = null;
      this.#loadStart = null;
      const looping = new InvalidOperationError({
        code: "page.looping",
        message: `the page was reloaded ${this.#reloads.length} times in a minute`,
        cause: error,
        context: { reloads: this.#reloads.length },
      });
      logError(looping);
      this.#options.record?.(looping, "stopped");
      return "stopped";
    }
    this.#reloads.push(now);
    this.#recovered = true;
    // The reloaded page is watched again from its first beat, and given its time to load.
    this.#lastBeat = null;
    this.#startLoad();
    this.#options.reload();
    return "reload-page";
  }
}

/**
 * Resolves true once the window's own page loaded: its `loaded` also settles for a blank page
 * that no other load followed (#1584), which is no page, so the page is asked where it is. A page
 * that cannot be asked, or is blank, is not loaded, and its wait stays the short one.
 */
async function pageLoadedForReal(window: WatchableWindow): Promise<boolean> {
  try {
    await window.loaded;
    const origin = scriptValue(await window.evaluate("location.protocol"));
    return typeof origin === "string" && origin !== "" && !isBlankOrigin(origin);
  } catch (error) {
    // A window closed or stuck before it answered is not loaded; the failure is logged.
    logFailure(error, "page");
    return false;
  }
}

/**
 * A window's watched page: the bound function to hand the page, and `attach`, which starts the
 * watch on the window once it is open and ends it when the window closes.
 */
export interface WatchedPage {
  readonly binding: (message: unknown) => Promise<unknown>;
  attach(window: WatchableWindow): void;
}

/**
 * What the watch needs of a window: to load its page again, to hear when it loaded and closed, and
 * to show a notice in place of a page that will not load.
 */
export interface WatchableWindow {
  reload(): void;
  readonly loaded: Promise<unknown>;
  readonly closed: Promise<unknown>;
  evaluate(script: string): Promise<unknown>;
  showNotice(notice: WindowNotice): void;
}

/**
 * A watched page whose crashes go to `record`. Messages before `attach` are refused.
 */
export function watchedPage(
  record: (error: NotoriousError, did: CrashAction) => void,
  now?: () => number,
  gaveUp: () => void = () => {},
): WatchedPage {
  let watchdog: PageWatchdog | null = null;
  return {
    binding: (message) => Promise.resolve(watchdog?.hear(message) ?? null),
    attach: (window) => {
      const dog = new PageWatchdog({
        reload: () => window.reload(),
        giveUp: () => {
          window.showNotice(pageNotLoadingNotice());
          gaveUp();
        },
        record,
        ...(now === undefined ? {} : { now }),
      });
      watchdog = dog;
      dog.expectLoad();
      void pageLoadedForReal(window).then((real) => real && dog.loaded());
      const stop = dog.watch();
      void window.closed.then(() => {
        stop();
        watchdog = null;
      });
    },
  };
}
