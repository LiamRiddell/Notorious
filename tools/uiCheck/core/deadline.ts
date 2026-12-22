/**
 * @module
 * Deadlines for everything the check waits on. A page that never answers, a script that never
 * returns or a pointer move the browser never acknowledges would otherwise hold the run forever,
 * so every call on a page gets a deadline of its own, and the run as a whole gets one too. A call
 * past its deadline fails closed with a `TimeoutError`, which the engine reports as that target's
 * failure; the run goes on with a fresh page.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["page call"] --> RACE{"answers before its deadline?"}
 *   RACE -->|yes| VALUE["its value"]
 *   RACE -->|no| TIMEOUT["TimeoutError: the target fails, the page is replaced"]
 * ```
 */
import type { CheckPage } from "./browser.ts";
import { TimeoutError } from "./validation.ts";

/**
 * How long each kind of page call may take, in milliseconds.
 */
export interface PageLimits {
  /**
   * Going to an address and waiting until the page is drawn and settled.
   */
  readonly open: number;
  /**
   * Running a script, pressing a key, moving or pressing the pointer, or closing the page.
   */
  readonly call: number;
  /**
   * Taking a picture.
   */
  readonly screenshot: number;
}

/**
 * The limits a run uses unless it names its own: a story may take a minute to settle (the
 * screenshot tool's own wait), and no single script or key press needs more than 30 seconds.
 */
export const DEFAULT_PAGE_LIMITS: PageLimits = Object.freeze({
  open: 90_000,
  call: 30_000,
  screenshot: 30_000,
});

/**
 * Answers `work`'s value, or throws a `TimeoutError` naming `what` when it has not settled within
 * `milliseconds`. The timer is always cleared, so a run that ends leaves nothing pending.
 */
export async function withDeadline<Value>(
  work: Promise<Value>,
  milliseconds: number,
  what: string,
): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new TimeoutError({
          message: `${what} did not finish within ${milliseconds} ms`,
          context: { milliseconds },
        }),
      );
    }, milliseconds);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The page with a deadline on every call: `limits.open` for opening, `limits.screenshot` for a
 * picture and `limits.call` for the rest.
 */
export function guardPage(page: CheckPage, limits: PageLimits): CheckPage {
  return {
    open: (url) => withDeadline(page.open(url), limits.open, "opening the page"),
    evaluate: (script) => withDeadline(page.evaluate(script), limits.call, "a script in the page"),
    pressKey: (key) => withDeadline(page.pressKey(key), limits.call, "a key press"),
    pointerMove: (x, y) => withDeadline(page.pointerMove(x, y), limits.call, "a pointer move"),
    pointerDown: () => withDeadline(page.pointerDown(), limits.call, "a pointer press"),
    pointerUp: () => withDeadline(page.pointerUp(), limits.call, "a pointer release"),
    screenshot: (path) => withDeadline(page.screenshot(path), limits.screenshot, "a picture"),
    close: () => withDeadline(page.close(), limits.call, "closing the page"),
  };
}

/**
 * True once `deadline` (a time from `Date.now()`) has passed; a run with no deadline never ends
 * early.
 */
export function pastDeadline(deadline: number | null, now: number = Date.now()): boolean {
  return deadline !== null && now >= deadline;
}
