/**
 * @module
 * What a copy writes to the system clipboard and how a paste finds it again (#126, ADR-0069).
 * One copy writes three formats in one go, through the browser's `copy` event, so no permission
 * is asked:
 *
 * - `application/x-notorious-fragment+json`: the board fragment as JSON (ADR-0060), which a
 *   Chromium webview (WebView2) keeps for any page of its own, so another window pastes it whole;
 * - `text/html`: simple HTML of the blocks' titles and text, whose root element carries the
 *   fragment as base64url JSON in `data-notorious-clipboard`, so the fragment survives where a
 *   custom format is dropped and a rich text editor pastes readable text;
 * - `text/plain`: the blocks as Markdown, top to bottom then left to right, each title a heading
 *   and each block's text after it, blocks apart by a blank line.
 *
 * A paste reads the custom format first, then the HTML's attribute; anything else is not a copy
 * of blocks and is left to whatever else reads it. Nothing read is trusted: the fragment is read
 * whole by `readFragment` before it is sent, and again by the command.
 */
import { escapeMarkup } from "@notorious/common";
import type { BoardFragment, FragmentBlock } from "@notorious/model/fragment";
import { MAX_FRAGMENT_TEXT } from "@notorious/model/fragment";
import { ignoreExpected } from "@notorious/validation/errors";

/**
 * The clipboard format holding the fragment as JSON.
 */
export const FRAGMENT_TYPE = "application/x-notorious-fragment+json";

/**
 * The attribute of the HTML's root element holding the fragment as base64url JSON.
 */
export const FRAGMENT_ATTRIBUTE = "data-notorious-clipboard";

/**
 * The most characters of clipboard text read for a fragment: a fragment's text limit with room
 * for its JSON and its base64 encoding. Anything longer is not read.
 */
export const MAX_CLIPBOARD_CHARACTERS = MAX_FRAGMENT_TEXT * 2;

/**
 * The part of a `DataTransfer` the clipboard formats use, so tests and stories stand in for it.
 */
export interface ClipboardData {
  getData(format: string): string;
  setData(format: string, data: string): void;
  /**
   * The files a paste carries, a screenshot or a copied picture among them (#195); none when
   * left out.
   */
  readonly files?: ArrayLike<Blob & { readonly name: string; readonly type: string }> | null;
}

/**
 * Blocks in reading order: top to bottom, then left to right.
 */
function readingOrder(blocks: readonly FragmentBlock[]): FragmentBlock[] {
  return [...blocks].sort((left, right) => (left.y - right.y) || (left.x - right.x));
}

/**
 * The blocks of a fragment as Markdown: each block's title as a heading when it has one, then
 * its text, the blocks apart by a blank line, in reading order. A block with neither is left out.
 */
export function fragmentMarkdown(fragment: BoardFragment): string {
  const parts: string[] = [];
  for (const block of readingOrder(fragment.blocks)) {
    const lines: string[] = [];
    const title = block.title.trim();
    if (title !== "") lines.push(`## ${title.replace(/\s+/g, " ")}`);
    // Trimmed natively: a pattern for trailing space is quadratic on a long run of it (#807).
    if (block.text.trim() !== "") lines.push(block.text.trimEnd());
    if (lines.length > 0) parts.push(lines.join("\n\n"));
  }
  return parts.join("\n\n");
}

/**
 * Text as base64url of its UTF-8 bytes.
 */
export function toBase64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * Base64url back to text, or null when it is not base64url of UTF-8 text.
 */
export function fromBase64Url(encoded: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(encoded)) return null;
  try {
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    // Not base64url, or not UTF-8 text: atob refused it with a DOMException, or the decoder with
    // a TypeError.
    ignoreExpected(error, DOMException, TypeError);
    return null;
  }
}

/**
 * The blocks of a fragment as simple HTML whose root carries the fragment itself: each title a
 * heading and each text a paragraph, lines kept, everything escaped, so script-shaped text stays
 * text.
 */
export function fragmentHtml(fragment: BoardFragment, json: string): string {
  const body = readingOrder(fragment.blocks).map((block) => {
    const title = block.title.trim() === "" ? "" : `<h2>${escapeMarkup(block.title)}</h2>`;
    const text = block.text === ""
      ? ""
      : `<p>${block.text.split("\n").map(escapeMarkup).join("<br>")}</p>`;
    return `${title}${text}`;
  }).join("");
  return `<div ${FRAGMENT_ATTRIBUTE}="${toBase64Url(json)}">${body}</div>`;
}

/**
 * Writes a fragment to the clipboard in its three formats.
 */
export function writeFragment(data: ClipboardData, fragment: BoardFragment): void {
  const json = JSON.stringify(fragment);
  data.setData(FRAGMENT_TYPE, json);
  data.setData("text/html", fragmentHtml(fragment, json));
  data.setData("text/plain", fragmentMarkdown(fragment));
}

/**
 * JSON read without trusting it: the value, or undefined when it is not JSON.
 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    // JSON.parse refuses text that is not JSON with a SyntaxError.
    ignoreExpected(error, SyntaxError);
    return undefined;
  }
}

/**
 * The fragment a clipboard's HTML carries in its root's attribute, as JSON text, or null.
 */
export function fragmentInHtml(html: string): string | null {
  if (html.length > MAX_CLIPBOARD_CHARACTERS) return null;
  const match = new RegExp(`${FRAGMENT_ATTRIBUTE}="([A-Za-z0-9_-]*)"`).exec(html);
  return match?.[1] === undefined ? null : fromBase64Url(match[1]);
}

/**
 * What a clipboard holds that may be a copy of blocks: the value read from the custom format or
 * the HTML's attribute, still unread by any schema; undefined when it holds none.
 */
export function clipboardFragment(data: ClipboardData): unknown {
  const read = (format: string): string => {
    try {
      return data.getData(format);
    } catch (error) {
      // A clipboard that refuses a format (a DOMException) holds none of it.
      ignoreExpected(error, DOMException);
      return "";
    }
  };
  const custom = read(FRAGMENT_TYPE);
  if (custom !== "" && custom.length <= MAX_CLIPBOARD_CHARACTERS) return parseJson(custom);
  const json = fragmentInHtml(read("text/html"));
  return json === null ? undefined : parseJson(json);
}

/**
 * A file a paste carries.
 */
export type PastedFile = Blob & { readonly name: string; readonly type: string };

/**
 * The pictures a paste carries: its files whose type says picture; each is still told by its
 * bytes when it is added.
 */
export function pastedPictures(data: ClipboardData): PastedFile[] {
  const files = data.files;
  if (files === undefined || files === null) return [];
  return Array.from(files).filter((file) => file.type.startsWith("image/"));
}
