/**
 * @module
 * Where onboarding looks for a vault a lost app data folder left behind: the folder of the first
 * vault in the place it is offered, and nothing else. One path is looked at, never a listing
 * (security.md, fence two).
 */
import { join } from "@std/path";
import { MANIFEST_FILE } from "@notorious/vault";
import { logFailure } from "./failureLog.ts";

/**
 * The folder of a vault named `name` in `location`, or null: one path is looked at, never a
 * listing (security.md, fence two). A place that cannot be looked at is logged; none there is the
 * ordinary case.
 */
export async function lostVault(location: string, name: string): Promise<string | null> {
  const folder = join(location, name);
  try {
    const manifest = await Deno.stat(join(folder, MANIFEST_FILE));
    return manifest.isFile ? folder : null;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
    return null;
  }
}
