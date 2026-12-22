/**
 * @module
 * The mark a development bundle carries (ADR-0641). `deno task page:dev` writes its bundle to the
 * same `apps/desktop/ui/generated/page.js` the desktop app and the packages read, and that bundle
 * holds the hot apply runtime. The first line of a development bundle is this marker, and
 * `deno task bundle` writes a bundle without it, so a run or a package of the app can refuse a
 * development bundle in plain words.
 */
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * The first line of every development bundle.
 */
export const DEV_BUNDLE_MARKER = "/* notorious-dev-bundle */";

/**
 * How many bytes from the start of a bundle are read to look for the marker.
 */
const HEAD_BYTES = 256;

/**
 * Whether `head`, the start of a bundle, carries the development marker.
 */
export function isDevBundle(head: string): boolean {
  return head.startsWith(DEV_BUNDLE_MARKER);
}

/**
 * Whether the file at `path` is a development bundle; a file that is missing is not.
 */
export async function fileIsDevBundle(path: string | URL): Promise<boolean> {
  let file: Deno.FsFile;
  try {
    file = await Deno.open(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
  try {
    const buffer = new Uint8Array(HEAD_BYTES);
    const read = await file.read(buffer);
    return isDevBundle(new TextDecoder().decode(buffer.subarray(0, read ?? 0)));
  } finally {
    file.close();
  }
}

/**
 * Refuses a run or a package of the app while `path` is a development bundle.
 */
export async function refuseDevBundle(path: string | URL): Promise<void> {
  if (await fileIsDevBundle(path)) {
    throw new InvalidOperationError({
      message: "this is a dev bundle from deno task page:dev; run deno task bundle",
    });
  }
}
