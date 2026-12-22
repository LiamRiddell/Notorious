/**
 * @module
 * What each file dropped on the board becomes (#195, ADR-0117), decided by its bytes, never its
 * name: a picture the image block shows (`readImageHeader`) becomes an image; a `.md` or `.txt`
 * file of text becomes a note holding it; a `.mmd` or `.mermaid` file of at most 50,000
 * characters becomes a Mermaid diagram (#1905); a `.csv` or `.tsv` file becomes stickies, as
 * pasted spreadsheet cells do; anything else is refused by name with the reason. A file named like a
 * picture whose bytes are not one is refused as no picture, so `photo.png` that is a program never
 * reaches anything. Reading a file only splits its text; nothing in it runs.
 */
import { MAX_MERMAID_PASTE, readImageHeader } from "@notorious/model/blocks";
import { ignoreExpected } from "@notorious/validation/errors";
import { MAX_OPERATION_TEXT } from "@notorious/protocol";
import { commaSeparated, tabSeparated } from "./clipboardTables.ts";
import { translate } from "./language.ts";
import type { PictureFile } from "./pictureAdd.ts";

/**
 * The most files one drop adds; the rest are refused with the limit.
 */
export const MAX_DROP_FILES = 50;

/**
 * Picture formats the webview cannot show, refused as such rather than as unknown files.
 */
const UNSHOWN_PICTURES: ReadonlySet<string> = new Set(["heic", "heif", "tif", "tiff", "psd"]);

/**
 * The extensions a picture is named with, whose bytes must then be a picture.
 */
const PICTURE_NAMES: ReadonlySet<string> = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "svg",
]);

/**
 * The extensions a Mermaid source is named with (#1905), which Mermaid's own tools give it.
 */
const DIAGRAM_NAMES: readonly string[] = ["mmd", "mermaid"];

/**
 * The character a UTF-8 file may start with to say it is UTF-8, left out of its text.
 */
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

/**
 * What a dropped file becomes: an image, a note, stickies from a table, or a refusal.
 */
export type DroppedFile =
  | { readonly kind: "picture"; readonly file: PictureFile }
  | { readonly kind: "text"; readonly name: string; readonly text: string }
  | { readonly kind: "cells"; readonly name: string; readonly rows: readonly string[][] }
  | { readonly kind: "diagram"; readonly name: string; readonly source: string }
  | { readonly kind: "refused"; readonly name: string; readonly reason: string };

/**
 * A file name's extension, lowercased, as letters and digits only, or "" for none.
 */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  const extension = name.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,10}$/.test(extension) ? extension : "";
}

/**
 * The text of a file of text, or null for bytes that are not UTF-8 text or hold control
 * characters only a program or a picture holds.
 */
export function fileText(bytes: Uint8Array): string | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    // The decoder refuses bytes that are not UTF-8 with a TypeError.
    ignoreExpected(error, TypeError);
    return null;
  }
  // A NUL or another control character but tab, line breaks and form feed is never in a text
  // file.
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0c && code !== 0x0d) {
      return null;
    }
  }
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
}

/**
 * What one dropped file becomes, from its name (only ever shown, and read for its extension) and
 * its bytes.
 */
export function droppedFile(name: string, bytes: Uint8Array): DroppedFile {
  const header = readImageHeader(bytes);
  if (header.ok) return { kind: "picture", file: { name, bytes } };
  const extension = extensionOf(name);
  if (header.problem === "too_large" || header.problem === "too_many_pixels") {
    return { kind: "refused", name, reason: header.message };
  }
  if (PICTURE_NAMES.has(extension)) return { kind: "refused", name, reason: header.message };
  if (UNSHOWN_PICTURES.has(extension)) {
    return { kind: "refused", name, reason: translate("dropFiles.unsupportedImage") };
  }
  if (DIAGRAM_NAMES.includes(extension)) return diagramFile(name, bytes);
  if (["md", "markdown", "txt", "csv", "tsv"].includes(extension)) {
    return textFile(name, extension, bytes);
  }
  const reason = extension === ""
    ? translate("dropFiles.cannotAddUnnamed")
    : translate("dropFiles.cannotAdd", { extension });
  return { kind: "refused", name, reason };
}

/**
 * A dropped `.mmd` or `.mermaid` file: a diagram of its source, read as text only and never run,
 * or refused when it is no text, holds nothing, or is longer than a diagram holds.
 */
function diagramFile(name: string, bytes: Uint8Array): DroppedFile {
  const text = fileText(bytes);
  if (text === null) return { kind: "refused", name, reason: translate("dropFiles.notText") };
  if (text.trim() === "") return { kind: "refused", name, reason: translate("dropFiles.empty") };
  if (text.length > MAX_MERMAID_PASTE) {
    return {
      kind: "refused",
      name,
      reason: translate("dropFiles.tooLong", { max: MAX_MERMAID_PASTE }),
    };
  }
  return { kind: "diagram", name, source: text };
}

/**
 * A dropped file of text: a note holding it, or stickies from its table, or refused when it is no
 * text, holds nothing, or is longer than a note holds.
 */
function textFile(name: string, extension: string, bytes: Uint8Array): DroppedFile {
  const text = fileText(bytes);
  if (text === null) return { kind: "refused", name, reason: translate("dropFiles.notText") };
  if (text.trim() === "") return { kind: "refused", name, reason: translate("dropFiles.empty") };
  if (extension === "csv" || extension === "tsv") {
    const rows = extension === "csv" ? commaSeparated(text) : tabSeparated(text);
    return { kind: "cells", name, rows };
  }
  if (text.length > MAX_OPERATION_TEXT) {
    return {
      kind: "refused",
      name,
      reason: translate("dropFiles.tooLong", { max: MAX_OPERATION_TEXT }),
    };
  }
  return { kind: "text", name, text };
}

/**
 * The one web address a drop of links carries, http or https only, or null: a `text/uri-list`
 * holding one such address besides its comments.
 */
export function droppedAddress(uriList: string): string | null {
  const addresses = uriList.split(/\r?\n/).map((line) => line.trim()).filter((line) =>
    line !== "" && !line.startsWith("#")
  );
  if (addresses.length !== 1) return null;
  const [address = ""] = addresses;
  // Text that is not an address parses as null, and is no link.
  const url = URL.parse(address);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") ? url.href : null;
}
