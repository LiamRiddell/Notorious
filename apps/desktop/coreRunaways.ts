/**
 * @module
 * What the core host does about workers that would not stop (ADR-0451): it ends the core worker
 * through its life, and when the app holds more runaways than it tolerates, it keeps the restart
 * in the crash log and has Windows start the app again, or leaves the core stopped where Windows
 * will not, so nothing claims a restart that is not happening.
 *
 * ```mermaid
 * flowchart TD
 *   RUNAWAYS["worker.runaways"] --> LOG["crash log: restart-app"]
 *   LOG --> RESTART{"Windows will restart the app?"}
 *   RESTART -->|"yes"| END["the process ends as a crash; Windows starts it again"]
 *   RESTART -->|"no"| STOPPED["the core is left stopped: the crash screen"]
 * ```
 */
import { type NotoriousError, toNotoriousError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { stopWorker } from "@notorious/protocol";
import type { CrashLog } from "@notorious/core";

/**
 * The part of a core worker that ending it uses.
 */
export interface EndableWorker {
  readonly life?: Int32Array;
  terminate(): void;
}

/**
 * Ends a core worker. One with a life is asked to stop first and ended once idle or past its
 * grace, and one that runs on is kept in the host's ledger of runaways; one without (a test's
 * stand-in) is terminated. A worker that will not end is logged.
 */
export function endCoreWorker(worker: EndableWorker): void {
  if (worker.life !== undefined) {
    void stopWorker(worker.life, () => worker.terminate(), { part: "core" });
    return;
  }
  try {
    worker.terminate();
  } catch (error) {
    logError(toNotoriousError(error, "core"));
  }
}

/**
 * Keeps the app restart in the crash log first, since a restart ends the process, then restarts
 * the app; where it cannot, `stopForGood` leaves the core stopped, with `error` as the cause.
 */
export async function restartTheApp(
  error: NotoriousError,
  crashLog: CrashLog | null,
  restartApp: () => boolean,
  stopForGood: (why: string, cause: NotoriousError) => void,
): Promise<void> {
  try {
    await crashLog?.record(error, "restart-app");
  } catch (failure) {
    // A log that cannot be written never holds the recovery back; why is logged.
    logError(toNotoriousError(failure, "core"));
  }
  if (restartApp()) return;
  stopForGood("work that could not be stopped is still running", error);
}
