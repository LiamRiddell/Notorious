/**
 * @module
 * Waits for a stopped child process to end, for a moment at most.
 */
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * Resolves once `child` has ended, or after `ms` when it has not. A process that cannot be waited
 * for is passed over: the caller carries on either way.
 */
export async function endedWithin(child: Deno.ChildProcess, ms: number): Promise<void> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      child.status.then(() => undefined),
      new Promise<void>((resolve) => limit = setTimeout(resolve, ms)),
    ]);
  } catch (error) {
    loggedFallback(error, undefined, "process");
  } finally {
    clearTimeout(limit);
  }
}
