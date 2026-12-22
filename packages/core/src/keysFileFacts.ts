/**
 * @module
 * The app snapshot's word on the file the model keys are kept in while it is locked (#1538,
 * ADR-0352): whether it exists, so Settings asks for the passphrase it was made with once, or for
 * a new one twice. Nothing while the keys are open or kept elsewhere.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import type { Unlocking } from "./keyStore.ts";

/**
 * `keysFileMade` for the snapshot, or nothing. A file that cannot be looked at is taken to exist,
 * which asks for the passphrase it was made with, the one the person can have; the failure is
 * logged and the snapshot still comes.
 */
export async function keysFileFacts(
  unlocking: Unlocking | undefined,
): Promise<{ readonly keysFileMade?: boolean }> {
  if (unlocking === undefined || !unlocking.locked) return {};
  const made = await unlocking.exists().catch((error: unknown) =>
    loggedFallback(error, true, "core")
  );
  return { keysFileMade: made };
}
