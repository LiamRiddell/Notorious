/**
 * @module
 * What another app put on the clipboard, read as the paste takes it (#193): an address, HTML that
 * reads as some text, or plain text. Split from `boardClipboard.ts`, which re-exports nothing.
 */
import {
  CommandError,
  htmlToMarkdown,
  MAX_PASTED_HTML,
  type PastedContent,
  singleUrl,
} from "@notorious/commands";
import type { ClipboardData } from "./clipboardFormats.ts";

/**
 * Whether HTML reads as some text. HTML that converts to more than a note holds (#805) counts as
 * text too: the paste sends it on, and the command refuses it by name.
 */
function readsAsText(html: string): boolean {
  try {
    return htmlToMarkdown(html).trim() !== "";
  } catch (error) {
    if (error instanceof CommandError) return true;
    throw error;
  }
}

/**
 * What another app put on the clipboard, as `board.clipboard.paste` takes it (#193): text that is
 * one http or https address first (Edge's link format puts a titled link in the HTML as well),
 * then the HTML when it reads as some text, then the plain text; null when it holds nothing but
 * space.
 */
export function externalContent(data: ClipboardData): PastedContent | null {
  const plain = data.getData("text/plain");
  if (singleUrl(plain) !== null) return { text: plain };
  const html = data.getData("text/html");
  // HTML past what a paste reads is taken unread, and refused by its size.
  if (html.length > MAX_PASTED_HTML) return { html };
  if (html.trim() !== "" && readsAsText(html)) return { html };
  return plain.trim() === "" ? null : { text: plain };
}
