/**
 * @module
 * Removes or moves a test's folder while something is still letting go of it. A vault's worker may
 * write a file as the folder is being removed, which fails as "Directory not empty" on Linux (os
 * error 39, #4008) and macOS (os error 66). Windows holds a folder for a moment after a process
 * ends or while a scanner reads it, so a removal or a move is refused as access denied or a
 * sharing violation (os errors 5, 32, 33 and 145). Such a refusal passes when tried again, within
 * a limit, so a test never waits on a guess at how long a busy machine takes.
 *
 * The test kit (`#test-kit`) re-exports `removeWithRetry` and `renameWithRetry`, which every test
 * that removes or moves a folder something may still hold uses.
 */

/**
 * The most times a removal or a move is tried: with the pause, about ten seconds.
 */
export const FOLDER_ATTEMPTS = 200;

/**
 * The pause between two tries, in milliseconds.
 */
export const FOLDER_PAUSE_MS = 50;

/**
 * Whether `error` is a refusal by the disk that passes when tried again, whatever the operation:
 * a permission a scanner holds for a moment, a file or folder another process has open, or one
 * that is busy. The whole code is matched, so os error 390 is not os error 39.
 */
function isHeldForAMoment(error: unknown): boolean {
  if (error instanceof Deno.errors.PermissionDenied || error instanceof Deno.errors.Busy) {
    return true;
  }
  return /os error (5|16|32|33)\b/.test(String(error));
}

/**
 * Whether `error` is the kind of refusal to remove a folder that passes when tried again: a
 * folder that was not empty by the time it was removed, or one held for a moment. Anything else,
 * a path that is not a folder, say, is not.
 */
export function isTransientRemoval(error: unknown): boolean {
  if (isHeldForAMoment(error)) return true;
  const text = String(error);
  return /os error (39|66|145)\b/.test(text) || text.includes("Directory not empty");
}

/**
 * Whether `error` is the kind of refusal to move a folder that passes when tried again: one held
 * for a moment, by a scanner or a handle just closed. A folder that is not there, or a place to
 * move it to that is taken, is not, and neither is a "not empty" answer, which a move onto a
 * folder that has files gives and no wait changes.
 */
export function isTransientRename(error: unknown): boolean {
  return isHeldForAMoment(error);
}

/**
 * What a retried step does: the `attempts` allowed, the `pauseMs` between two, and whether a
 * failure is `transient`.
 */
interface Retrying {
  readonly attempts: number;
  readonly pauseMs: number;
  readonly transient: (error: unknown) => boolean;
}

/**
 * Runs `step` again every `pauseMs` while it fails with a transient refusal, up to `attempts`
 * tries; a failure that is not transient is thrown at once, and so is the last transient one.
 */
async function retrying(step: () => Promise<void>, how: Retrying): Promise<void> {
  for (let attempt = 1;; attempt++) {
    try {
      return await step();
    } catch (error) {
      // Written so a count that is no number still tries once and then gives the failure.
      if (!how.transient(error) || !(attempt < how.attempts)) throw error;
      await new Promise((done) => setTimeout(done, how.pauseMs));
    }
  }
}

/**
 * Removes `folder` and everything in it, trying again every `pauseMs` for up to `attempts` tries
 * when the refusal is a transient one; a folder already gone is removed, and any other failure is
 * thrown at once, as is the last transient one. `remove` is `Deno.remove` unless a test stands in.
 */
export async function removeWithRetry(
  folder: string | URL,
  remove: (path: string | URL, options: { recursive: boolean }) => Promise<void> = Deno.remove,
  attempts: number = FOLDER_ATTEMPTS,
  pauseMs: number = FOLDER_PAUSE_MS,
): Promise<void> {
  try {
    await retrying(() => remove(folder, { recursive: true }), {
      attempts,
      pauseMs,
      transient: isTransientRemoval,
    });
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}

/**
 * Moves `from` to `to`, trying again every `pauseMs` for up to `attempts` tries when the refusal
 * is a transient one: on Windows a folder a scanner is reading, or whose last handle was closed a
 * moment ago, is refused as access denied. Any other failure, a folder that is not there
 * included, is thrown at once, as is the last transient one. `rename` is `Deno.rename` unless a
 * test stands in.
 */
export async function renameWithRetry(
  from: string,
  to: string,
  rename: (from: string, to: string) => Promise<void> = Deno.rename,
  attempts: number = FOLDER_ATTEMPTS,
  pauseMs: number = FOLDER_PAUSE_MS,
): Promise<void> {
  await retrying(() => rename(from, to), { attempts, pauseMs, transient: isTransientRename });
}
