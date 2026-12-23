import { renameWithRetry } from "#test-kit";
/**
 * @module
 * Moving an open vault's folder in a test, as a person does in the file manager: Windows refuses a
 * folder some process still has a file open in (the core's index or its workers closing a file the
 * change just wrote), and the move goes through a moment later, so it is tried again.
 */

/**
 * Renames `from` to `to`, trying again for up to two seconds while Windows refuses it with
 * PermissionDenied; any other failure, and a refusal that outlasts the two seconds, is thrown.
 */
export async function renameWhenFree(from: string, to: string): Promise<void> {
  for (let attempt = 0;; attempt++) {
    try {
      await renameWithRetry(from, to);
      return;
    } catch (error) {
      if (!(error instanceof Deno.errors.PermissionDenied) || attempt >= 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
