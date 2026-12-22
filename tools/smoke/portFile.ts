/**
 * @module
 * Reads the file WebView2 writes its DevTools port into, while it may still be writing it. The
 * file is missing before the browser makes it, and on Windows a read can hit a sharing violation
 * (os error 32) in the moment the browser holds it open; both mean "not there yet", and the caller
 * asks again.
 */

/**
 * Whether `error` is Windows' sharing violation: another process has the file open without letting
 * it be read.
 */
export function isSharingViolation(error: unknown): boolean {
  return error instanceof Error && error.message.includes("(os error 32)");
}

/**
 * The text of the port file, or null while there is none or the browser holds it: any other
 * failure is the caller's.
 */
export async function readPortFile(
  path: string,
  read: (path: string) => Promise<string> = Deno.readTextFile,
): Promise<string | null> {
  try {
    return await read(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound || isSharingViolation(error)) return null;
    throw error;
  }
}
