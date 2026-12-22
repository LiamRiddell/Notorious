/**
 * @module
 * The results of a run that ended before an isolate ran it (a refusal), and the words of a script
 * that does not type-check, split from the loader so each stays small.
 */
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
 * What a script that does not type-check is told: each error by its line, one a line.
 */
function typeMessage(errors: readonly CheckError[]): string {
  const lines = errors.map((error) => `line ${error.line}: ${error.message}`);
  return `the script does not type-check, so nothing ran:\n${lines.join("\n")}`;
}
