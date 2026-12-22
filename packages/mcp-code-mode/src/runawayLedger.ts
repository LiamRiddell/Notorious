/**
 * @module
 * Code Mode's own ledger of workers that would not stop (final pass F1 of the security review,
 * ADR-0451). `Worker.terminate()` cannot end a worker stuck in a native call, so a script that gets
 * one stuck leaves a host running, which the core's rule (two runaways restart the app) used to
 * turn into a restart any agent could cause. Code Mode's isolate hosts and type checkers are now
 * stopped into a ledger of their own: past MAX_CODE_MODE_RUNAWAYS stuck hosts no more is started
 * and runs are answered that Code Mode is paused (`codemode.paused`), while the app and every
 * other worker carry on. A stuck host leaves the count when it ends.
 */
import {
  assertLedgerMayStart,
  runawayCount,
  type StopOutcome,
  stopWorker,
} from "@notorious/protocol/workerLife";

/**
 * The name of Code Mode's ledger.
 */
export const CODE_MODE_LEDGER = "codemode";

/**
 * How many stuck hosts Code Mode tolerates before it starts no more.
 */
export const MAX_CODE_MODE_RUNAWAYS = 2;

/**
 * Refuses to start a Code Mode host or checker while MAX_CODE_MODE_RUNAWAYS of them are stuck.
 */
export function assertCodeModeMayStart(): void {
  assertLedgerMayStart(CODE_MODE_LEDGER, MAX_CODE_MODE_RUNAWAYS, "agent");
}

/**
 * How many Code Mode hosts are stuck now.
 */
export function codeModeRunaways(): number {
  return runawayCount(CODE_MODE_LEDGER);
}

/**
 * Stops a Code Mode worker, keeping one that will not stop in Code Mode's ledger.
 */
export function stopCodeModeWorker(
  life: Int32Array,
  terminate: () => void,
): Promise<StopOutcome> {
  return stopWorker(life, terminate, { part: "agent", ledger: CODE_MODE_LEDGER });
}
