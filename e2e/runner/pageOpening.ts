/**
 * @module
 * Waiting for the app's page to open in a `@window` run (#4521). On a computer with more to do than
 * it can, the page takes longer than any number of seconds chosen on a quiet one, and a scenario
 * that gives up on it says nothing about the app. So the wait ends when the page is there, or when
 * it stands still: each look asks the page how far it is, a page that is busy answers late, and only
 * looks that find nothing new count against it. A page that never opens fails within half a minute
 * on a quiet computer, and the failure says that the app did not open.
 *
 * A slow computer and a slow app look the same from outside, so they are told apart by the
 * processor time the page itself has used: a starved page has used little of it, and one that kept
 * its own thread busy for half a minute is at fault however long that took.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Looking: the page is asked for
 *   Looking --> Looking: something new is there, the count starts again
 *   Looking --> Looking: nothing new, one more look counts
 *   Looking --> Open: loaded, and the app's bindings are there
 *   Looking --> Failed: 300 looks found nothing new, or five minutes are over
 * ```
 */
import { list, number, object, read, text } from "@notorious/validation";
import type { MediaDevtools, MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { ScenarioError } from "./gherkin.ts";

/**
 * The part of a page that waiting for it needs.
 */
export interface OpeningPage {
  readonly goto: MediaPage["goto"];
  evaluate(script: string): Promise<string>;
}

/**
 * What tells a page that gets nowhere from one that is only slow.
 */
export interface OpeningSigns {
  /**
   * How many requests the app's own server has taken so far. A page that still asks for something is
   * not standing still.
   */
  answered(): number;
  /**
   * The processor time the page's own thread has used so far, in seconds.
   */
  worked(): Promise<number>;
}

/**
 * How long a wait for a page may be, and when a page that stands still has failed.
 */
export interface OpeningLimits {
  /**
   * How many looks in a row may find nothing new.
   */
  readonly stillLooks: number;
  /**
   * How long it waits between two looks, in milliseconds.
   */
  readonly pauseMs: number;
  /**
   * The longest it waits in all, in milliseconds, for a page that never answers or never ends.
   */
  readonly longestMs: number;
  /**
   * The most processor time the page may use before it is there, in seconds.
   */
  readonly mostWork: number;
}

/**
 * Half a minute of standing still on a quiet computer, half a minute of work, and five minutes in all.
 */
const LIMITS: OpeningLimits = { stillLooks: 300, pauseMs: 100, longestMs: 300_000, mostWork: 30 };

/**
 * What the page says of itself: how far it is, and "open" once it is loaded with the app's bindings.
 */
const HOW_FAR = "(document.readyState === 'complete' && window.bindings && " +
  "typeof window.bindings.notoriousRequest === 'function') ? 'open' : [document.readyState, " +
  "performance.getEntriesByType('resource').length, " +
  "document.getElementsByTagName('*').length].join(' ')";

/**
 * What a page that loads itself again answers a look with: the words it had are gone, and new ones
 * come. That is something new, and no failure.
 */
const LOADS_AGAIN = "loading again";

/**
 * How far `page` is, also while it loads itself again.
 */
async function howFarIs(page: OpeningPage): Promise<string> {
  try {
    return await page.evaluate(HOW_FAR);
  } catch (error) {
    if (error instanceof Error && /Execution context was destroyed/.test(error.message)) {
      return LOADS_AGAIN;
    }
    throw error;
  }
}

/**
 * The failure of a page that did not open, and how far it was when last asked.
 */
function didNotOpen(why: string, howFar: string): ScenarioError {
  const at = howFar === "" ? "It never answered." : `Last seen at: ${howFar}.`;
  return new ScenarioError("scenario.invalid", `The app did not open: ${why}. ${at}`);
}

/**
 * What `work` gives, or null when `forMs` is over first. The work itself is left to end by itself,
 * and what it fails with after that is of no use to anybody.
 */
async function within<Result>(work: Promise<Result>, forMs: number): Promise<Result | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, forMs));
  });
  try {
    return await Promise.race([work, over]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks for `origin` and waits for its first bytes, no longer than `forMs`. The rest is watched, where
 * waiting for `load` would run into the browser's own limit.
 */
async function asksFor(page: OpeningPage, origin: string, forMs: number): Promise<void> {
  try {
    await page.goto(origin, { waitUntil: "commit", timeout: forMs });
  } catch (error) {
    throw new ScenarioError("scenario.invalid", "The app did not open: its page never came", error);
  }
}

/**
 * Loads `origin` in `page` and waits until the app is there, going by `signs`. Throws
 * `scenario.invalid` when the page never comes, stands still, never ends loading, or was busy for
 * longer than an app may be.
 */
export async function opensPage(
  page: OpeningPage,
  origin: string,
  signs: OpeningSigns,
  limits: OpeningLimits = LIMITS,
): Promise<void> {
  const end = performance.now() + limits.longestMs;
  await asksFor(page, origin, limits.longestMs);
  let howFar = "";
  let seen = "";
  for (let still = 0; still <= limits.stillLooks;) {
    const left = end - performance.now();
    const now = left > 0 ? await within(howFarIs(page), left) : null;
    if (now === null) throw didNotOpen("the page was still loading after the longest wait", howFar);
    if (now === "open") {
      const worked = await signs.worked();
      if (worked <= limits.mostWork) return;
      throw didNotOpen(`the page was busy for ${Math.round(worked)} seconds first`, howFar);
    }
    howFar = now;
    const sign = `${now} ${signs.answered()}`;
    still = sign === seen ? still + 1 : 0;
    seen = sign;
    await new Promise((resolve) => setTimeout(resolve, limits.pauseMs));
  }
  throw didNotOpen("the page stood still while it was loading", howFar);
}

/**
 * What the browser's devtools say of a page's own work.
 */
const METRICS = object({
  metrics: list(
    object({ name: text({ max: 200 }), value: number({ min: 0, max: Number.MAX_SAFE_INTEGER }) }),
    { max: 1_000 },
  ),
});

/**
 * Starts counting the processor time of the page behind `devtools`, and answers how to read it, in
 * seconds. It is the time its own thread ran and not the time that passed, so a computer with no
 * processor to spare adds nothing to it. A browser that says nothing of it is a failure, since an app
 * that froze would pass unseen.
 */
export async function workOf(devtools: MediaDevtools): Promise<() => Promise<number>> {
  await devtools.send("Performance.enable", { timeDomain: "threadTicks" });
  return async () => {
    const { metrics } = read(METRICS, await devtools.send("Performance.getMetrics"));
    const work = metrics.find((one) => one.name === "TaskDuration");
    if (work !== undefined) return work.value;
    throw new ScenarioError(
      "scenario.invalid",
      "The browser does not say how long its page worked",
    );
  };
}
