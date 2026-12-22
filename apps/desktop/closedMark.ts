/**
 * @module
 * The mark a close by Windows leaves. Alt+F4 or the taskbar's Close window ends `deno desktop`
 * at once, before the core can save and clear its session marker, so without this the next
 * start would say Notorious closed unexpectedly. The window's close handler writes this small
 * file synchronously, the only work sure to finish, and the next start takes it, telling the
 * core the last session ended because the person closed it. Every change was already written
 * to a vault before it counted, so nothing is lost either way.
 */
import { join } from "@std/path";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The file's name in the app data folder.
 */
export const CLOSED_MARK_FILE = "closed-by-windows";

/**
 * Writes the mark now, synchronously. A folder that cannot be written leaves no mark, and the
 * next start reports the end as it would have before.
 */
export function writeClosedMark(folder: string, now: Date = new Date()): void {
  try {
    Deno.writeTextFileSync(join(folder, CLOSED_MARK_FILE), now.toISOString());
  } catch (error) {
    // Nowhere to write: the process is ending either way, and why is logged.
    logError(UnexpectedError.from(error, "shell"));
  }
}

/**
 * Whether the last session left the mark, removing it so it is read once. A mark that cannot be
 * removed counts as none, so a stuck file never hides a real crash at every later start.
 */
export function takeClosedMark(folder: string): boolean {
  const path = join(folder, CLOSED_MARK_FILE);
  try {
    if (!Deno.statSync(path).isFile) return false;
    Deno.removeSync(path);
    return true;
  } catch (error) {
    // No mark is how almost every start finds it; any other failure is logged, and also counts
    // as none.
    if (!(error instanceof Deno.errors.NotFound)) logError(UnexpectedError.from(error, "shell"));
    return false;
  }
}
