/**
 * @module
 * Hears what page code hands to the platform's `reportError`, which the page's watchdog hears as
 * `page.unhandled`, so a test can say a failure was reported and none ends the test as an
 * uncaught error.
 */

/**
 * What `run` handed to `reportError` while it ran, each report caught here and kept in order.
 * A report made after `run` settles is not heard.
 */
export async function reported(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: Event) => {
    event.preventDefault();
    heard.push(event instanceof ErrorEvent ? event.error : event);
  };
  globalThis.addEventListener("error", listener);
  try {
    await run();
    // A report made by a promise handler that settles with `run` is heard before it stops.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.removeEventListener("error", listener);
  }
  return heard;
}

/**
 * The reasons of the promises left rejected with no handler while `run` ran, each caught here and
 * kept in order, so a test can say a failure that is not the expected one was thrown on (the
 * page's watchdog hears an unhandled rejection) and none ends the test as an uncaught error.
 */
export async function unhandled(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: PromiseRejectionEvent) => {
    event.preventDefault();
    heard.push(event.reason);
  };
  globalThis.addEventListener("unhandledrejection", listener);
  try {
    await run();
    // A rejection is said to be unhandled once the tasks queued with it have run.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.removeEventListener("unhandledrejection", listener);
  }
  return heard;
}
