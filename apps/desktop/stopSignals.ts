/**
 * @module
 * Stopping cleanly when the process is told to stop. Ctrl+C in the terminal running
 * `deno task dev` or `deno task page:dev`, Ctrl+Break, or closing that terminal would otherwise
 * end the process at once, before the core saves and clears its session marker, and the next
 * start would report a crash that never happened (app-flows.md, section 1). On the first
 * signal the app stops as Quit does and then exits; a second signal while it stops exits at
 * once, leaving the marker, since the stop did not finish.
 *
 * ```mermaid
 * flowchart LR
 *   Signal[Ctrl+C or Ctrl+Break] --> First{First signal?}
 *   First -->|yes| Stop[Save, clear the marker] --> Exit[Exit 0]
 *   First -->|no| Now[Exit 130 at once]
 * ```
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The signals that ask the process to stop: Ctrl+C and Ctrl+Break on Windows (closing the
 * console window arrives as Ctrl+Break), and the usual three elsewhere.
 */
export const STOP_SIGNALS: readonly Deno.Signal[] = Deno.build.os === "windows"
  ? ["SIGINT", "SIGBREAK"]
  : ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * The exit code after a second signal cut a stop short: 128 plus SIGINT's number, as shells
 * report an interrupted program.
 */
export const INTERRUPTED_EXIT = 130;

/**
 * What stopping on a signal uses from the runtime; tests give their own.
 */
export interface SignalRuntime {
  readonly listen: (signal: Deno.Signal, handler: () => void) => void;
  readonly forget: (signal: Deno.Signal, handler: () => void) => void;
  readonly exit: (code: number) => void;
}

/**
 * The runtime's own signal listeners and exit.
 */
const DENO_RUNTIME: SignalRuntime = {
  listen: (signal, handler) => Deno.addSignalListener(signal, handler),
  forget: (signal, handler) => Deno.removeSignalListener(signal, handler),
  exit: (code) => Deno.exit(code),
};

/**
 * Runs `stop` on the first stop signal and then exits with 0, or with INTERRUPTED_EXIT when a
 * second signal arrives first. A signal this platform cannot listen for is skipped. Answers a
 * function that stops listening.
 */
export function stopOnSignals(
  stop: () => Promise<void>,
  runtime: SignalRuntime = DENO_RUNTIME,
  signals: readonly Deno.Signal[] = STOP_SIGNALS,
): () => void {
  let stopping = false;
  const handler = () => {
    if (stopping) return runtime.exit(INTERRUPTED_EXIT);
    stopping = true;
    // A stop that fails still exits: the marker it could not clear reports the failure next time.
    // Why it failed is logged.
    void stop().catch((error: unknown) => logError(UnexpectedError.from(error, "shell")))
      .finally(() => runtime.exit(0));
  };
  const listened: Deno.Signal[] = [];
  for (const signal of signals) {
    try {
      runtime.listen(signal, handler);
      listened.push(signal);
    } catch (error) {
      // Deno refuses a signal this platform does not deliver with a TypeError, which is safe to
      // pass over; anything else is logged, and the other signals are still listened for.
      if (!(error instanceof TypeError)) logError(UnexpectedError.from(error, "shell"));
    }
  }
  return () => {
    for (const signal of listened) runtime.forget(signal, handler);
  };
}
