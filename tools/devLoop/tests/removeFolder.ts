/**
 * @module
 * Removes a test's scratch folder even while Windows is still letting go of it: a process that has
 * just ended, or a scanner reading its files, can hold a folder for a moment, and the removal then
 * fails with a sharing violation (os error 32) or "directory not empty" (os error 145).
 */

/**
 * The most times a removal is tried.
 */
const ATTEMPTS = 40;

/**
 * Whether `error` is the kind of refusal that passes when tried again.
 */
function isTransient(error: unknown): boolean {
  if (error instanceof Deno.errors.PermissionDenied) return true;
  const text = String(error);
  return text.includes("os error 32") || text.includes("os error 145") ||
    text.includes("os error 5");
}

/**
 * Removes `folder` and everything in it, trying again every 250 ms for up to ten seconds when the
 * refusal is a transient one; any other failure is thrown at once, and so is the last transient
 * one.
 */
export async function removeWithRetry(folder: string): Promise<void> {
  for (let attempt = 1;; attempt++) {
    try {
      return await Deno.remove(folder, { recursive: true });
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      if (!isTransient(error) || attempt >= ATTEMPTS) throw error;
      await new Promise((done) => setTimeout(done, 250));
    }
  }
}
