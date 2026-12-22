/**
 * @module
 *
 * Capturing every error (ADR-0321): the top level of each worker, of the core and of the host
 * listens for `error` and `unhandledrejection`, turns what was thrown into a NotoriousError (an
 * unknown throw becomes `unexpected` with the original as its cause), logs it and hands it to
 * the watchdog that owns that part. Nothing is swallowed: an error while logging or reporting
 * is itself logged, and a log that cannot be written falls back to standard error, where there
 * is one, and to the lines kept for the next route. Part of the heavy errors module
 * (`@notorious/validation/errorReports`, ADR-0326).
 */
import type { ErrorPart } from "./errorCodes.ts";
import { type NotoriousError, toNotoriousError } from "./notoriousError.ts";
import { attempt } from "./errorText.ts";
import { logError } from "./errorLog.ts";

/**
 * The global scope errors are captured on: a worker's `self`, the page's `window` or the host's
 * `globalThis`.
 */
export interface ErrorScope {
  addEventListener(type: "error" | "unhandledrejection", listener: (event: Event) => void): void;
  removeEventListener(
    type: "error" | "unhandledrejection",
    listener: (event: Event) => void,
  ): void;
}

/**
 * How a scope's errors are captured.
 */
export interface CaptureOptions {
  /**
   * What the scope is: an error with no part of its own is said to come from here.
   */
  readonly part: ErrorPart;
  /**
   * The watchdog of this part, told each error after it is logged; it acts on the error's
   * recovery.
   */
  readonly report?: (error: NotoriousError) => void;
  /**
   * True when the watchdog recovers the scope itself, so the runtime's own handling (ending a
   * worker, ending the process) is prevented. Left false, the runtime still ends what failed,
   * as a worker's supervisor expects.
   */
  readonly handled?: boolean;
}

/**
 * The value an `error` or `unhandledrejection` event carries.
 */
function thrownBy(event: Event): unknown {
  if ("reason" in event) return event.reason;
  if ("error" in event && event.error !== undefined && event.error !== null) return event.error;
  return "message" in event && typeof event.message === "string" ? event.message : event.type;
}

/**
 * Logs and reports one thrown value. An error thrown while doing so is logged too, once, so an
 * error while handling an error is never lost and never loops.
 */
export function captureThrown(thrown: unknown, options: CaptureOptions): NotoriousError {
  const error = toNotoriousError(thrown, options.part);
  logError(error);
  try {
    options.report?.(error);
  } catch (secondFailure) {
    // The watchdog itself failed: that is logged, and not reported again.
    logError(toNotoriousError(secondFailure, options.part));
  }
  return error;
}

/**
 * Captures every error `scope` would otherwise leave unhandled; answers the function that stops.
 */
export function captureErrors(scope: ErrorScope, options: CaptureOptions): () => void {
  const listener = (event: Event) => {
    if (options.handled === true) event.preventDefault();
    attempt(() => captureThrown(thrownBy(event), options), null);
  };
  scope.addEventListener("error", listener);
  scope.addEventListener("unhandledrejection", listener);
  return () => {
    scope.removeEventListener("error", listener);
    scope.removeEventListener("unhandledrejection", listener);
  };
}
