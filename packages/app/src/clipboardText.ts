/**
 * @module
 * Copying a line of text to the system clipboard and saying what came of it, for the buttons
 * that read Copied: the crash report's Copy report (#467) and the agent address's Copy (#1198).
 * Copied is shown only once the write resolved; a missing clipboard or a refused write is
 * `failed`, never an unhandled rejection.
 */
import { isExpected } from "@notorious/validation/errors";

/**
 * What came of the last copy: nothing yet, copied, or refused by the clipboard.
 */
export type CopyOutcome = "idle" | "copied" | "failed";

/**
 * What can write text to the clipboard: the page's own, or none where the page has no access.
 */
export interface ClipboardWriter {
  writeText(text: string): Promise<void>;
}

/**
 * The page's clipboard, or undefined where there is no page or the page has no access.
 */
export function pageClipboard(): ClipboardWriter | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.clipboard;
}

/**
 * Copies `text` whole, answering `copied` once the clipboard took it and `failed` when there
 * is no clipboard or it refused, threw or rejected.
 */
export async function copyText(
  clipboard: ClipboardWriter | undefined,
  text: string,
): Promise<"copied" | "failed"> {
  if (clipboard === undefined) return "failed";
  try {
    await clipboard.writeText(text);
    return "copied";
  } catch (error) {
    // The clipboard refused the text, or the page may not write it (a DOMException), or the
    // clipboard has no way to write text (a TypeError): platform classes, which the second
    // script's copy of this file reads too. Anything else is `failed` as well, since the crash
    // screen's Copy must keep working, and goes to the page's watchdog.
    if (!isExpected(error, [DOMException, TypeError])) reportError(error);
    return "failed";
  }
}
