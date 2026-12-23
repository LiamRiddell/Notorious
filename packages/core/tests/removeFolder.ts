/**
 * @module
 * Removes a test's folder while something is still letting go of it: a vault's worker may write a
 * file as the folder is being removed, which fails as "Directory not empty" on Linux (os error 39,
 * #4008) and macOS (os error 66), and Windows holds a folder for a moment after a process ends
 * (os errors 32, 145 and 5). Such a refusal passes when tried again.
 */

/**
 * The most times a removal is tried: with the pause, about ten seconds.
 */
export const REMOVE_ATTEMPTS = 200;

/**
 * The pause between two tries, in milliseconds.
 */
export const REMOVE_PAUSE_MS = 50;

/**
 * Whether `error` is the kind of refusal that passes when tried again: a folder that was not
 * empty by the time it was removed, a file another process holds, or a permission a scanner
 * holds for a moment. Anything else, a path that is not a folder, say, is not.
 */
export function isTransientRemoval(error: unknown): boolean {
  if (error instanceof Deno.errors.PermissionDenied) return true;
  const text = String(error);
  // The whole code is matched, so os error 390 is not os error 39.
  return /os error (39|66|32|145|5)\b/.test(text) || text.includes("Directory not empty");
}

/**
 * Removes `folder` and everything in it, trying again every `pauseMs` for up to `attempts` tries
 * when the refusal is a transient one; a folder already gone is removed, and any other failure is
 * thrown at once, as is the last transient one. `remove` is `Deno.remove` unless a test stands in.
 */
export async function removeWithRetry(
  folder: string,
  remove: (path: string, options: { recursive: boolean }) => Promise<void> = Deno.remove,
  attempts: number = REMOVE_ATTEMPTS,
  pauseMs: number = REMOVE_PAUSE_MS,
): Promise<void> {
  for (let attempt = 1;; attempt++) {
    try {
      return await remove(folder, { recursive: true });
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      // Written so a count that is no number still tries once and then gives the failure.
      if (!isTransientRemoval(error) || !(attempt < attempts)) throw error;
      await new Promise((done) => setTimeout(done, pauseMs));
    }
  }
}
