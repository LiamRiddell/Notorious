/**
 * @module
 * When a window's own page has loaded (#1584). A web view may report a load for the blank page it
 * starts on (`about:blank`) before the page it was sent to: on Linux about one start in six said the
 * page loaded from `about://` while the page went on to draw from its local address. A load of a
 * blank page is therefore not the page's. The watch asks the page where it is at each load, logs a
 * blank one for what it is and waits for the next, and settles on the first load that is not blank,
 * logging where that page came from and whether it has `window.bindings`. A blank load followed
 * by no other is asked again after `BLANK_WAIT_MS`, and whatever it finds is logged and settles the
 * watch, so a window never waits for ever on a load event that does not come.
 *
 * ```mermaid
 * flowchart LR
 *   LOAD["load event"] --> ASK["Ask the page: origin, bindings"]
 *   ASK -->|"about:"| BLANK["Log the blank load, wait for the next"]
 *   ASK -->|"its own address"| DONE["Log where it loaded from; settle"]
 *   ASK -->|"cannot be asked"| FAILED["Log why; settle"]
 *   BLANK -->|"no other load in BLANK_WAIT_MS"| AGAIN["Ask again; log; settle"]
 * ```
 */
import { ownField } from "@notorious/validation";

/**
 * The part of a window the watch needs: its load events and running a script in its page.
 */
export interface LoadingWindow extends EventTarget {
  executeJs(script: string): Promise<unknown>;
}

/**
 * Asks a loaded page where it came from and whether the runtime gave it its bound functions.
 */
export const LOADED_PAGE_SCRIPT =
  `({ origin: location.protocol + "//" + location.host, bindings: typeof globalThis.bindings })`;

/**
 * How long, in milliseconds, a window that reported a blank load waits for its page's own load
 * before asking the page again.
 */
export const BLANK_WAIT_MS = 10_000;

/**
 * The value a script run in the page answered: `{ ok, value }` from `deno desktop`, unwrapped.
 */
export function scriptValue(result: unknown): unknown {
  if (
    result !== null && typeof result === "object" && Object.hasOwn(result, "ok") &&
    Object.hasOwn(result, "value")
  ) {
    return ownField(result, "ok") === true ? ownField(result, "value") : null;
  }
  return result;
}

/**
 * Where a page says it is, read from what LOADED_PAGE_SCRIPT answered: its origin cut to 80
 * characters, or `?` when it said none, and the type of its `window.bindings`.
 */
export function readLoadedPage(result: unknown): { origin: string; bindings: string } {
  const read = scriptValue(result);
  const origin = ownField(read, "origin");
  const bindings = ownField(read, "bindings");
  return {
    origin: typeof origin === "string" ? origin.slice(0, 80) : "?",
    bindings: typeof bindings === "string" ? bindings.slice(0, 20) : "?",
  };
}

/**
 * Whether an origin is a blank page's (`about:blank` reads as `about://`), not a page of the app.
 */
export function isBlankOrigin(origin: string): boolean {
  return origin.toLowerCase().startsWith("about:");
}

/**
 * Settles once `window`'s own page has loaded, logging with `log` each blank load and where the
 * page loaded from. Never rejects: a page that cannot be asked is logged and settles it.
 */
export function watchPageLoad(
  window: LoadingWindow,
  log: (line: string) => void,
  blankWaitMs: number = BLANK_WAIT_MS,
): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = (line: string) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    window.removeEventListener("load", onLoad);
    log(line);
    resolve();
  };
  // Asks the page where it is; a blank page is waited past unless this is the last ask.
  const ask = async (last: boolean) => {
    try {
      const page = readLoadedPage(await window.executeJs(LOADED_PAGE_SCRIPT));
      if (settled) return;
      if (!last && isBlankOrigin(page.origin)) {
        log(`window: a blank page (${page.origin}) loaded first; waiting for the page itself`);
        clearTimeout(timer);
        timer = setTimeout(() => void ask(true), blankWaitMs);
        return;
      }
      const lost = last && isBlankOrigin(page.origin) ? ", and no other load came" : "";
      settle(`window: page loaded from ${page.origin}; window.bindings is ${page.bindings}${lost}`);
    } catch (error) {
      settle(`window: page loaded, but could not be asked about its bindings (${String(error)})`);
    }
  };
  const onLoad = () => void ask(false);
  window.addEventListener("load", onLoad);
  return promise;
}
