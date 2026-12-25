/**
 * @module
 * The results of a run that ended before an isolate ran it (a refusal), and the words of a script
 * that does not type-check, split from the loader so each stays small.
 */
import { type SemanticAnswer } from "./checker/semanticChecker.ts";
import { BUSY_RETRY_MS } from "./runSlots.ts";
import { type RunError, type RunErrorCode, type RunResult } from "./runTypes.ts";
import { type CheckError } from "./typeStripper.ts";

/**
 * A run that ended before an isolate ran it.
 */
export function refusedRun(
  code: RunErrorCode,
  message: string,
  started: number,
  line?: number,
  retryAfterMs?: number,
): RunResult {
  const error: RunError = line === undefined ? { code, message } : { code, message, line };
  return {
    ok: false,
    error: retryAfterMs === undefined ? error : { ...error, retryAfterMs },
    output: "",
    omitted: 0,
    calls: 0,
    startMs: 0,
    cpuMs: -1,
    wallMs: performance.now() - started,
  };
}

/**
 * The result of a script the computer was too busy to check (ADR-0723), told with `message` and
 * when to send it again. It never ran, so its key pays for the check alone and may send it again.
 */
export function busyRefusal(message: string, started: number): RunResult {
  const refused = refusedRun("codemode.busy", message, started, undefined, BUSY_RETRY_MS);
  return { ...refused, cpuMs: 0 };
}

/**
 * The result of a script that does not type-check: every error by its line, and nothing ran.
 */
export function typesRefusal(
  errors: readonly CheckError[],
  line: number,
  started: number,
): RunResult {
  const refused = refusedRun("codemode.types", typeMessage(errors), started, line);
  const error = refused.error === undefined ? {} : { error: { ...refused.error, errors } };
  return { ...refused, ...error };
}

/**
 * What the type check's `answer`, which took `passedMs` on the clock, means for a run: what it costs
 * the run's key, and the refusal of a script that does not check or could not be, or null for one
 * that may run. A checker that cannot be had lets the script run.
 *
 * A key pays for the work of its check and not for the wait on a busy computer, or it would be
 * refused as past its time for having waited (ADR-0723).
 */
export function readCheck(
  answer: SemanticAnswer,
  passedMs: number,
  started: number,
): { readonly costMs: number; readonly refusal: RunResult | null } {
  if (answer.kind === "unavailable") return { costMs: passedMs, refusal: null };
  const costMs = Math.min(answer.workMs ?? passedMs, passedMs);
  if (answer.kind === "clean") return { costMs, refusal: null };
  if (answer.kind === "busy") return { costMs, refusal: busyRefusal(answer.message, started) };
  const refusal = typesRefusal(answer.errors, answer.errors[0]?.line ?? 0, started);
  // Nothing ran, so where the check's work is known so is the whole cost; where it is not, as when
  // a script went past its limit, the key pays for all the time it held its slot.
  return { costMs, refusal: answer.workMs === undefined ? refusal : { ...refusal, cpuMs: 0 } };
}

/**
 * What a script that does not type-check is told: each error by its line, one a line.
 */
function typeMessage(errors: readonly CheckError[]): string {
  const lines = errors.map((error) => `line ${error.line}: ${error.message}`);
  return `the script does not type-check, so nothing ran:\n${lines.join("\n")}`;
}
