/**
 * @module
 * Runs a child Deno process with a deadline. The workbench builds a surface in a process of its
 * own, and that process runs `deno bundle` and Tailwind in turn; any of them could hang on a
 * network fetch or a stuck file, so each is killed at its deadline and refused with a
 * `TimeoutError` that names what it was doing.
 */
import { TimeoutError } from "../core/validation.ts";

/**
 * How long one workbench step may take: a build of one surface takes seconds, and the first
 * Tailwind fetch a minute at most.
 */
export const STEP_DEADLINE = 180_000;

/**
 * The output of `command` run with `options`, or a `TimeoutError` naming `what` when it is still
 * running after `milliseconds` (the process is killed then).
 */
export async function outputWithin(
  command: string,
  options: Omit<Deno.CommandOptions, "signal">,
  what: string,
  milliseconds: number = STEP_DEADLINE,
): Promise<Deno.CommandOutput> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try {
    const result = await new Deno.Command(command, { ...options, signal: controller.signal })
      .output();
    if (controller.signal.aborted) throw timedOut(what, milliseconds);
    return result;
  } catch (error) {
    // Deno answers a killed child either as a failed output or as the abort's own error.
    if (controller.signal.aborted && !(error instanceof TimeoutError)) {
      throw timedOut(what, milliseconds);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The refusal of a step that ran past its deadline.
 */
function timedOut(what: string, milliseconds: number): TimeoutError {
  return new TimeoutError({
    message: `${what} did not finish within ${Math.round(milliseconds / 1000)} s and was stopped`,
    context: { milliseconds },
  });
}
