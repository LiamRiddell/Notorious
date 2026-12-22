/**
 * @module
 * The license and the third-party notices a build carries (#1201), which Settings, About shows
 * under "Open source licenses" through `app.notices.read`. Every build includes `LICENSE` and
 * `THIRD_PARTY_NOTICES.md` (`--include`), which `deno task licenses:notices` writes from
 * `deno.lock`, and the download carries both beside the app. The core reads them only when
 * asked, so they never sit in the app's snapshot.
 */
import { logFailure } from "./failureLog.ts";
import type { OpenSourceNoticesView } from "@notorious/protocol";
import { MAX_NOTICES_LENGTH } from "@notorious/protocol";

/**
 * The license Notorious is under, as the build carries it.
 */
export const SHIPPED_LICENSE = new URL("../../../LICENSE", import.meta.url);

/**
 * The third-party notices, as the build carries them.
 */
export const SHIPPED_NOTICES = new URL("../../../THIRD_PARTY_NOTICES.md", import.meta.url);

/**
 * Reads a text file the build carries, or answers null when it is not there, is not text, or is
 * longer than `limit` characters. A file over the limit is not read past its size.
 */
export async function shippedText(
  file: URL,
  limit: number = MAX_NOTICES_LENGTH,
): Promise<string | null> {
  try {
    // A character takes at most three bytes of UTF-8, so a file of more than three bytes a
    // character is surely too long unread; one within that is measured once read.
    const { size, isFile } = await Deno.stat(file);
    if (!isFile || size > limit * 3) return null;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await Deno.readFile(file));
    return text.length > limit ? null : text.replace(/\r\n?/g, "\n");
  } catch (error) {
    // A build that ships no notices file has none to show; a file that cannot be read, or is
    // not UTF-8, is logged as well.
    if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
    return null;
  }
}

/**
 * The license and the notices the build carries, each null when it is missing.
 */
export async function shippedNotices(
  license: URL = SHIPPED_LICENSE,
  notices: URL = SHIPPED_NOTICES,
): Promise<OpenSourceNoticesView> {
  const [licenseText, noticesText] = await Promise.all([
    shippedText(license),
    shippedText(notices),
  ]);
  return { license: licenseText, notices: noticesText };
}
