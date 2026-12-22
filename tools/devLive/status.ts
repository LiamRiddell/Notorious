/**
 * @module
 * Where the watcher writes the build status, and the write itself: one small file beside the
 * bundle that the development server watches, so an error or a finished build reaches every open
 * tab the moment it happens.
 */
import { fromFileUrl, join } from "@std/path";
import { type BuildStatus } from "./events.ts";

/**
 * The status file's name, in the generated folder beside the bundle.
 */
export const STATUS_FILE = "page.status.json";

/**
 * The generated folder the bundle is written to.
 */
export const GENERATED_FOLDER = fromFileUrl(
  new URL("../../apps/desktop/ui/generated/", import.meta.url),
);

/**
 * Where the status is written.
 */
export const STATUS_PATH = join(GENERATED_FOLDER, STATUS_FILE);

/**
 * Writes `status` whole to `path`: a scratch file first and then a rename, so a reader never sees
 * half a status.
 */
export async function writeBuildStatus(
  path: string,
  status: Pick<BuildStatus, "state" | "message">,
  now: () => number = Date.now,
): Promise<void> {
  const body: BuildStatus = { version: 1, state: status.state, message: status.message, at: now() };
  const scratch = `${path}.writing`;
  await Deno.writeTextFile(scratch, JSON.stringify(body));
  await Deno.rename(scratch, path);
}
