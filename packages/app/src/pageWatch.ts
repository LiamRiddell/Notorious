/**
 * @module
 * The first script's hold on the page's watchdog (#1275, ADR-0324). From the page's first line it
 * catches what nothing handled (`error` and `unhandledrejection`) and keeps what the regions'
 * boundaries report; the watchdog itself (`pageWatchPart.ts`) is carried by the second script,
 * which the app asks for as it begins, and takes every failure held so far, oldest first. What
 * the watchdog decides reaches the screens through the app store: the page stopped (`fail`, the
 * crash screen, whose crash log names the page) or recovered (the banner). A page whose second script
 * cannot be had, and that can no longer run, stops on the crash screen at once.
 *
 * ```mermaid
 * flowchart LR
 *   CATCH["error, rejection, a boundary"] --> HELD{"watchdog in hand?"}
 *   HELD -->|"not yet"| QUEUE["held, the first 20"]
 *   HELD -->|"yes"| WATCH["pageWatchPart: report"]
 *   HELD -->|"none to be had"| FAIL["page.failed: the crash screen"]
 *   SECOND["the second script arrives"] --> START["startPageWatch: takes what was held"]
 *   WATCH --> STORE["the app store: stopped, recovered"]
 * ```
 */
import {
  PAGE_KEPT_SCREEN_KEY,
  PAGE_WATCH_BINDING,
  type PageReportCode,
} from "@notorious/protocol/pageWatch";
import { isNotoriousError } from "@notorious/validation/errors";
import { boundFunction } from "./pageBindings.ts";
import { loadCodemirror } from "./codemirror/host.ts";
import { readKept } from "./pageKeep.ts";
import { readHomeScroll } from "./homeScroll.ts";
import { readKeptScreen } from "./pageKeepScreen.ts";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";
import type { HeldFailure, PageWatch, WatchOptions } from "./pageWatchPart.ts";

/**
 * The most failures held before the watchdog is in hand; later ones are left out.
 */
export const MAX_HELD = 20;

/**
 * The watchdog once in hand, null when the second script holds none, undefined until then; and
 * what was reported before it was in hand.
 */
let watch: PageWatch | null | undefined = undefined;
const held: HeldFailure[] = [];

/**
 * Reports a failure to the watchdog, or holds it until the watchdog is in hand. Without one to be
 * had, a page that can no longer run stops on the crash screen.
 */
export function watchReport(code: PageReportCode, thrown: unknown, region = ""): void {
  if (watch) return void watch.report(code, thrown, region);
  if (held.length < MAX_HELD) held.push([code, thrown, region]);
  stopWithoutWatch();
}

/**
 * Stops the page on the crash screen when it failed and no watchdog is to be had.
 */
function stopWithoutWatch(): void {
  if (watch === null && held.some(([code]) => code === "page.failed")) {
    useAppStore.getState().fail("");
  }
}

/**
 * The selection a reload of `board` opens with, its panel opened; null for none, or before the
 * watchdog is in hand.
 */
export function keptSelection(board: string): readonly string[] | null {
  return watch?.restore(board) ?? null;
}

/**
 * What the watchdog is started with in this window: the host's bound function, the app store
 * (the board shown, and the crash screen and banner it tells) and the board store the view is
 * kept from, where the view is kept and its reader, and what was held.
 */
export function windowWatchOptions(
  keep: WatchOptions["keep"],
  keepScreen: WatchOptions["keep"] = null,
): WatchOptions {
  return {
    send: boundFunction(globalThis, PAGE_WATCH_BINDING),
    scope: globalThis,
    app: useAppStore,
    chrome: useBoardStore,
    keep,
    readKept,
    screen: {
      navigation: useAppStore,
      homeScroll: readHomeScroll,
      keep: keepScreen,
      readKept: readKeptScreen,
    },
    held,
  };
}

/**
 * Catches what nothing on the page handled from now on, and starts the watchdog once the second
 * script is in hand; `takeWatch` takes it, or that there is none.
 */
export function startWindowWatch(): void {
  const caught = (event: Event) => {
    // An error event carries what was thrown, a rejection its reason.
    const thrown = event.type === "error"
      ? Reflect.get(event, "error") ?? Reflect.get(event, "message")
      : Reflect.get(event, "reason");
    watchReport("page.unhandled", thrown);
  };
  globalThis.addEventListener("error", caught);
  globalThis.addEventListener("unhandledrejection", caught);
  loadCodemirror().then(
    (host) => {
      const parts = host.screens;
      return parts?.startPageWatch(
        windowWatchOptions(
          parts.sessionKeptStore(globalThis),
          parts.sessionKeptStore(globalThis, PAGE_KEPT_SCREEN_KEY),
        ),
      );
    },
    (error: unknown) => {
      // A second script that cannot be had rejects with a NotoriousError: no watchdog. Anything
      // else is held as a failure nothing handled.
      if (!isNotoriousError(error)) watchReport("page.unhandled", error);
      return undefined;
    },
  ).then(takeWatch);
}

/**
 * Takes the watchdog, or that there is none: a page that failed while it was awaited stops.
 */
export function takeWatch(taken: PageWatch | undefined | null): void {
  watch = taken ?? null;
  // The screen a reload kept (Settings, Home scrolled) opens through the app's navigation state.
  watch?.restoreScreen();
  stopWithoutWatch();
}
