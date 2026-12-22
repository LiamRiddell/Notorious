/**
 * @module
 * The strict checks every untrusted file passes before the vault writes it (ADR-0404 §3, S13,
 * #1665): its type is read from its bytes, never its name, and the stricter of name and bytes
 * wins. A file built to fool a reader is refused by name: a PDF that does not start at its first
 * byte (after white space), a file whose first kilobytes also hold HTML, SVG, ZIP or an
 * executable's signature (a polyglot), an MP4 whose boxes do not add up, JSON deeper than 64
 * levels or past 10 MB, and an SVG holding script. Text is typed by a classifier that marks HTML
 * and SVG, so HTML named `notes.txt` is kept as HTML and never shown.
 *
 * ```mermaid
 * flowchart LR
 *   BYTES["Bytes"] --> SIGNATURE["A signature at byte 0"]
 *   SIGNATURE -->|"binary"| POLYGLOT["Polyglot scan of the first 4 KiB"]
 *   SIGNATURE -->|"none"| TEXT["UTF-8 text: HTML, SVG, JSON, CSV or plain"]
 *   POLYGLOT --> TYPE["MIME type"]
 *   TEXT --> TYPE
 *   NAME["Name"] --> CLEAN["Cleaned: no folder, stream, device or look-alike dot"]
 * ```
 *
 * Nothing here decodes a picture or parses more than it must: JSON is scanned for its depth before
 * it is parsed, so a gigabyte of `[` is refused by its size without being read.
 */
import { readImageHeader } from "./imageFile.ts";

/**
 * The largest file the vault keeps: 1 GiB.
 */
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;

/**
 * The largest JSON file read through its parser: 10 MB.
 */
export const MAX_JSON_BYTES = 10 * 1024 * 1024;

/**
 * The deepest JSON a file may nest.
 */
export const MAX_JSON_DEPTH = 64;

/**
 * How far into a binary file the polyglot scan looks for another format's signature.
 */
export const POLYGLOT_SCAN_BYTES = 4 * 1024;

/**
 * The longest file name kept, in characters.
 */
export const MAX_FILE_NAME = 200;

/**
 * Why a file was refused.
 */
export type FileProblem =
  | "empty"
  | "too_large"
  | "polyglot"
  | "bad_pdf"
  | "bad_mp4"
  | "deep_json"
  | "bad_json"
  | "unsafe_svg"
  | "bad_picture";

/**
 * What the checks found: the file's MIME type read from its bytes, the extension it is saved
 * with, and a picture's size; or why it was refused.
 */
export type FileCheck =
  | {
    readonly ok: true;
    readonly type: string;
    readonly extension: string;
    readonly picture: { readonly width: number; readonly height: number } | null;
  }
  | { readonly ok: false; readonly problem: FileProblem; readonly message: string };

/**
 * A refusal.
 */
function refused(problem: FileProblem, message: string): FileCheck {
  return { ok: false, problem, message };
}

/**
 * An accepted file of `type`, saved with `extension`.
 */
function accepted(
  type: string,
  extension: string,
  picture: { width: number; height: number } | null = null,
): FileCheck {
  return { ok: true, type, extension, picture };
}

/**
 * `length` bytes from `at` read as Latin-1 text, cut at the end.
 */
function latin(bytes: Uint8Array, at: number, length: number): string {
  let text = "";
  const end = Math.min(bytes.length, at + length);
  for (let index = at; index < end; index++) text += String.fromCharCode(bytes[index] ?? 0);
  return text;
}

/**
 * True when `bytes` start with `signature` at `at`.
 */
function startsWith(bytes: Uint8Array, signature: readonly number[], at = 0): boolean {
  return signature.every((byte, index) => bytes[at + index] === byte);
}

/**
 * The markers of a format a reader takes from anywhere in a file's first bytes: HTML and SVG that
 * a browser would run, a ZIP's local header, and an executable's start (a Windows `MZ` with its
 * `PE` header, an ELF, a Mach-O).
 */
const MARKUP =
  /<(?:!doctype\s+html|html[\s>]|script[\s>]|svg[\s>]|body[\s>]|iframe[\s>]|head[\s>])/i;

/**
 * True when the first kilobytes of a binary file also hold another format a reader would take.
 */
function holdsAnotherFormat(bytes: Uint8Array): boolean {
  const scan = latin(bytes, 0, POLYGLOT_SCAN_BYTES);
  if (MARKUP.test(scan)) return true;
  // A ZIP's local file header or an executable's start, past byte 0 where its own format is.
  for (let at = 1; at < Math.min(bytes.length, POLYGLOT_SCAN_BYTES) - 3; at++) {
    if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04], at)) return true;
    if (startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46], at)) return true;
  }
  return scan.includes("MZ") && /MZ[\s\S]{58,}PE\0\0/.test(scan);
}

/**
 * True when an ISO media file's boxes, from byte 0, each name a size of at least 8 that fits in
 * what is left, end exactly at the file's end, and start with `ftyp`.
 */
function boxesAddUp(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  let boxes = 0;
  while (at < bytes.length) {
    if (bytes.length - at < 8) return false;
    let size = view.getUint32(at);
    // A size of 1 says a 64-bit size follows; 0 says the box runs to the end.
    if (size === 1) {
      if (bytes.length - at < 16) return false;
      const large = view.getBigUint64(at + 8);
      if (large > BigInt(bytes.length - at)) return false;
      size = Number(large);
    } else if (size === 0) {
      size = bytes.length - at;
    }
    if (size < 8 || size > bytes.length - at) return false;
    if (boxes === 0 && latin(bytes, at + 4, 4) !== "ftyp") return false;
    at += size;
    boxes++;
  }
  return boxes > 0;
}

/**
 * The binary formats told by their first bytes, each with its MIME type and extension.
 */
const BINARY: readonly {
  readonly type: string;
  readonly extension: string;
  readonly test: (bytes: Uint8Array) => boolean;
}[] = [
  {
    type: "application/zip",
    extension: "zip",
    test: (bytes) => startsWith(bytes, [0x50, 0x4b, 3, 4]),
  },
  {
    type: "video/webm",
    extension: "webm",
    test: (bytes) => startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]),
  },
  {
    type: "audio/wav",
    extension: "wav",
    test: (bytes) => latin(bytes, 0, 4) === "RIFF" && latin(bytes, 8, 4) === "WAVE",
  },
  {
    type: "audio/mpeg",
    extension: "mp3",
    test: (bytes) =>
      latin(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0),
  },
];

/**
 * The picture types by the header reader's format.
 */
const PICTURE_TYPES: Readonly<Record<string, readonly [string, string]>> = {
  png: ["image/png", "png"],
  jpeg: ["image/jpeg", "jpg"],
  gif: ["image/gif", "gif"],
  webp: ["image/webp", "webp"],
  bmp: ["image/bmp", "bmp"],
  svg: ["image/svg+xml", "svg"],
};

/**
 * True when SVG text holds anything that runs: a script, an event handler, a `javascript:`
 * address or a foreign object.
 */
function svgRuns(text: string): boolean {
  return /<script[\s>/]|\son[a-z]+\s*=|javascript:|<foreignobject[\s>]/i.test(text);
}

/**
 * The text a file holds, when it is UTF-8 with no NUL, else null.
 */
function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    // A byte that is no UTF-8 makes the file binary; anything else is no reading of the bytes.
    if (error instanceof TypeError) return null;
    throw error;
  }
}

/**
 * Scans JSON text for its nesting without building it: answers "deep" past `MAX_JSON_DEPTH`,
 * "unbalanced" when brackets do not pair, otherwise "ok". Strings are skipped with their escapes.
 */
export function jsonDepth(text: string): "ok" | "deep" | "unbalanced" {
  let depth = 0;
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (inString) {
      if (code === 0x5c) index++;
      else if (code === 0x22) inString = false;
      continue;
    }
    if (code === 0x22) inString = true;
    else if (code === 0x5b || code === 0x7b) {
      depth++;
      if (depth > MAX_JSON_DEPTH) return "deep";
    } else if (code === 0x5d || code === 0x7d) {
      depth--;
      if (depth < 0) return "unbalanced";
    }
  }
  return depth === 0 && !inString ? "ok" : "unbalanced";
}

/**
 * True when text reads as one JSON value: starts like one, nests within the limit and parses.
 */
function readsAsJson(text: string): FileCheck | null {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  const depth = jsonDepth(trimmed);
  if (depth === "deep") return refused("deep_json", `JSON nested past ${MAX_JSON_DEPTH} levels`);
  if (depth === "unbalanced") return null;
  try {
    JSON.parse(trimmed);
  } catch (error) {
    // Text that only looks like JSON is plain text; anything else is a fault and goes on.
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  return accepted("application/json", "json");
}

/**
 * What text is: HTML (never shown), SVG (a picture, refused when it runs anything), JSON, CSV or
 * plain text.
 */
function classifyText(text: string, named: string | null): FileCheck {
  const head = text.slice(0, POLYGLOT_SCAN_BYTES);
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) {
    if (svgRuns(text)) return refused("unsafe_svg", "This SVG holds a script, which is refused");
    return accepted("image/svg+xml", "svg");
  }
  if (MARKUP.test(head)) return accepted("text/html", "html");
  const json = readsAsJson(text);
  if (json !== null) return json;
  if (named === "csv" && text.includes(",")) return accepted("text/csv", "csv");
  return accepted("text/plain", "txt");
}

/**
 * The extension a cleaned name ends in, lowercased, or null.
 */
function extensionOf(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return null;
  return name.slice(dot + 1).toLowerCase();
}

/**
 * Checks an untrusted file's bytes, with the name it came with, and answers its type from its
 * bytes or why it is refused. Nothing is written by a check.
 */
export function checkFile(bytes: Uint8Array, name: string = ""): FileCheck {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return refused("empty", "This file is empty");
  }
  if (bytes.length > MAX_FILE_BYTES) return refused("too_large", "Larger than 1 GB");
  const named = extensionOf(cleanFileName(name));
  // A PDF starts at byte 0, or after white space; a marker later in the file is no PDF.
  const pdfAt = latin(bytes, 0, 1024).search(/\S/);
  if (latin(bytes, Math.max(pdfAt, 0), 5) === "%PDF-") {
    return holdsAnotherFormat(bytes)
      ? refused("polyglot", "This PDF also holds another kind of file")
      : accepted("application/pdf", "pdf");
  }
  if (named === "pdf" && latin(bytes, 0, 1024).includes("%PDF-")) {
    return refused("bad_pdf", "This PDF does not start where a PDF starts");
  }
  return checkBinary(bytes, named) ?? checkText(bytes, named);
}

/**
 * A binary file's type: an ISO media file whose boxes add up, a picture its header reads, or one
 * of the other binary formats; each refused as a polyglot when its first kilobytes hold another.
 * Null for bytes that start with no binary signature.
 */
function checkBinary(bytes: Uint8Array, named: string | null): FileCheck | null {
  const polyglot = () => refused("polyglot", "This file also holds another kind of file");
  // An ISO media file: its boxes must add up before its brand says video or AVIF.
  if (latin(bytes, 4, 4) === "ftyp") {
    if (!boxesAddUp(bytes)) return refused("bad_mp4", "This video's parts do not add up");
    if (holdsAnotherFormat(bytes)) return polyglot();
    const brand = latin(bytes, 8, 4);
    return brand === "avif" || brand === "avis"
      ? accepted("image/avif", "avif")
      : accepted("video/mp4", "mp4");
  }
  // A picture by its header; past the picture limit only the header's bytes are read.
  const header = readImageHeader(bytes.length > 30 * 1024 * 1024 ? bytes.subarray(0, 64) : bytes);
  if (header.ok && header.format !== "svg") {
    if (holdsAnotherFormat(bytes)) return polyglot();
    const [type, extension] = PICTURE_TYPES[header.format] ?? ["image/png", "png"];
    return accepted(type, extension, { width: header.width, height: header.height });
  }
  // The other binary formats; a ZIP holds other files' headers by its nature.
  for (const format of BINARY) {
    if (!format.test(bytes)) continue;
    if (format.extension !== "zip" && holdsAnotherFormat(bytes)) return polyglot();
    return accepted(format.type, format.extension);
  }
  // An executable is kept as plain bytes, never run and never shown.
  if (startsWith(bytes, [0x4d, 0x5a]) || startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46])) {
    return accepted("application/octet-stream", "bin");
  }
  return named === "bin" ? accepted("application/octet-stream", "bin") : null;
}

/**
 * A file with no binary signature: text by its classifier, JSON within its limits, or plain
 * bytes kept as BIN.
 */
function checkText(bytes: Uint8Array, named: string | null): FileCheck {
  // A file past the JSON limit that starts like JSON is refused by its size, never read, so a
  // gigabyte of `[` costs nothing.
  const first = latin(bytes, 0, 64).trimStart()[0];
  if ((first === "[" || first === "{") && bytes.length > MAX_JSON_BYTES) {
    return refused("bad_json", "Larger than 10 MB, the most a JSON file may be");
  }
  const text = textOf(bytes);
  if (text === null) return accepted("application/octet-stream", "bin");
  return classifyText(text, named);
}

/**
 * The names Windows keeps for its devices, which no file may take even with an extension.
 */
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;

/**
 * Characters that look like a dot and are not one: a name using them fakes an extension.
 */
const LOOK_ALIKE_DOTS = /[․。．﹒⸱⸳܁܂·‧・]/g;

/**
 * A name cut to `MAX_FILE_NAME` characters, keeping its extension (up to 16 characters) and never
 * half a character.
 */
function keepEnding(name: string): string {
  const characters = [...name];
  if (characters.length <= MAX_FILE_NAME) return name;
  const dot = name.lastIndexOf(".");
  const ending = dot > 0 && name.length - dot <= 17 ? name.slice(dot) : "";
  const stem = [...name.slice(0, name.length - ending.length)];
  return stem.slice(0, MAX_FILE_NAME - [...ending].length).join("") + ending;
}

/**
 * A file name made safe to keep and to write on any system: no folder, no stream after a colon,
 * no character Windows refuses or a control character, no look-alike dot, no trailing dot or
 * space, never a device name, at most `MAX_FILE_NAME` characters. A name that cleans to nothing
 * is "file".
 */
export function cleanFileName(name: string): string {
  if (typeof name !== "string") return "file";
  // Step 1: only the last part of a path, and only the file's own name before a stream.
  // A name longer than any path is cut first, keeping its end, where its extension is.
  let clean = name.length > 32_768 ? name.slice(-32_768) : name;
  clean = clean.slice(Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\")) + 1);
  // An NTFS stream name (`invoice.txt:Zone.Identifier`) keeps only the file's own name.
  const colon = clean.indexOf(":");
  if (colon >= 0) clean = clean.slice(0, colon);
  // Step 2: look-alike dots, refused and hidden characters go.
  clean = clean.normalize("NFC").replace(LOOK_ALIKE_DOTS, "_");
  clean = [...clean].filter((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code >= 0x20 && code !== 0x7f && !'<>:"/\\|?*'.includes(char) &&
      !(code >= 0x200b && code <= 0x200f) && !(code >= 0x202a && code <= 0x202e) &&
      !(code >= 0x2066 && code <= 0x2069);
  }).join("");
  // Step 3: cut to length with the extension kept, no trailing dot or space, never a device.
  clean = keepEnding(clean).replace(/[. ]+$/u, "").trim();
  if (clean === "") return "file";
  return DEVICE_NAME.test(clean) ? `_${clean}` : clean;
}
