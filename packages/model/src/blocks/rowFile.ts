/**
 * @module
 * A file attached to a table's row (#1411, ADR-0331): what kind it is, told by its bytes wherever
 * the kind has a signature and never by its name alone for a picture, and the name it is shown and
 * saved under. The page reads a file before it sends it, the core reads it again before the vault,
 * and the vault worker once more before it writes the blob, so a file the vault does not keep is
 * refused by name at every fence and nothing is written.
 *
 * ```mermaid
 * flowchart LR
 *   FILE["A file: its name and bytes"] --> PICTURE{"A picture by its bytes?"}
 *   PICTURE -->|"yes"| KEPT["Kept as the picture's blob, with its size"]
 *   PICTURE -->|"no"| NAMED{"Its name's kind, one the vault keeps?"}
 *   NAMED -->|"its bytes agree"| KEPT2["Kept under that kind's blob"]
 *   NAMED -->|"no"| REFUSED["Refused by name"]
 * ```
 */
import {
  IMAGE_EXTENSIONS,
  isDeviceName,
  MAX_FILE_NAME,
  MAX_ROW_FILE_BYTES,
  rowFileExtension,
  TABLE_FILE_EXTENSIONS,
  type TableFileExtension,
} from "@notorious/protocol";
import { MAX_IMAGE_FILE, readImageHeader } from "./imageFile.ts";
import { checkFile, cleanFileName } from "./fileChecks.ts";

/**
 * What a file attached to a row is: the extension its blob is kept under and, for a picture, its
 * size in pixels; or why it was refused, as a person reads it.
 */
export type RowFileReading =
  | {
    readonly ok: true;
    readonly extension: TableFileExtension;
    readonly width?: number;
    readonly height?: number;
  }
  | { readonly ok: false; readonly message: string };

/**
 * The kinds of file a row holds, named for a person, in the order a refusal lists them.
 */
export const ROW_FILE_KIND_WORDS =
  "pictures, PDFs, MP4 and WebM videos, MP3 and WAV sounds, and CSV, text, JSON and BIN files";

/**
 * The extensions a picture's name may end in, its blob's own and JPEG's long one.
 */
const PICTURE_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(IMAGE_EXTENSIONS),
  "jpeg",
]);

/**
 * How each kind that is not a picture is named in a refusal.
 */
const KIND_NAMES: Readonly<Record<TableFileExtension, string>> = Object.freeze({
  png: "PNG picture",
  jpg: "JPEG picture",
  gif: "GIF picture",
  webp: "WebP picture",
  avif: "AVIF picture",
  bmp: "BMP picture",
  svg: "SVG picture",
  pdf: "PDF",
  mp4: "MP4 video",
  webm: "WebM video",
  mp3: "MP3 sound",
  wav: "WAV sound",
  csv: "CSV file",
  txt: "text file",
  json: "JSON file",
  bin: "BIN file",
});

/**
 * A refusal with its message.
 */
function refused(message: string): RowFileReading {
  return { ok: false, message };
}

/**
 * The bytes at `at` read as Latin-1 text, `length` of them, or "" past the end.
 */
function ascii(bytes: Uint8Array, at: number, length: number): string {
  if (at + length > bytes.length) return "";
  return String.fromCharCode(...bytes.subarray(at, at + length));
}

/**
 * Whether `bytes` hold text in UTF-8 (a byte order mark allowed) with no NUL byte, as a CSV, a
 * text or a JSON file is.
 */
function isText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch (error) {
    // A byte that is no UTF-8 is refused as text; anything else is no reading of the bytes.
    if (error instanceof TypeError) return false;
    throw error;
  }
}

/**
 * Whether `bytes` hold one JSON value, in UTF-8.
 */
function isJson(bytes: Uint8Array): boolean {
  if (!isText(bytes)) return false;
  try {
    JSON.parse(new TextDecoder().decode(bytes));
    return true;
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

/**
 * Whether a PDF's header is in its first kilobyte, where readers look for it.
 */
function isPdf(bytes: Uint8Array): boolean {
  return ascii(bytes, 0, Math.min(bytes.length, 1024)).includes("%PDF-");
}

/**
 * Whether `bytes` hold the kind `extension` names, by the signature its files start with; a kind
 * with none (BIN) holds anything.
 */
function holdsKind(extension: TableFileExtension, bytes: Uint8Array): boolean {
  switch (extension) {
    case "pdf":
      return isPdf(bytes);
    case "avif":
      return ascii(bytes, 4, 4) === "ftyp" && ["avif", "avis"].includes(ascii(bytes, 8, 4));
    case "mp4":
      return ascii(bytes, 4, 4) === "ftyp";
    case "webm":
      return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    case "mp3":
      return ascii(bytes, 0, 3) === "ID3" ||
        (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0);
    case "wav":
      return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE";
    case "csv":
    case "txt":
      return isText(bytes);
    case "json":
      return isJson(bytes);
    case "bin":
      return true;
    default:
      // A picture's kind is read from its header (pictureOf), never here.
      return false;
  }
}

/**
 * The extension a file's name ends in, lowercased, JPEG's long one read as its short one; null
 * for a name with none.
 */
export function namedExtension(name: string): string | null {
  const base = baseName(name);
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  const extension = base.slice(dot + 1).toLowerCase();
  return extension === "jpeg" ? "jpg" : extension;
}

/**
 * The kind of file `extension` names, when it is one a row holds.
 */
function heldExtension(extension: string | null): TableFileExtension | null {
  return TABLE_FILE_EXTENSIONS.find((each) => each === extension) ?? null;
}

/**
 * What a picture file is, by its header, when its bytes are a picture or its name says it is
 * one; null when it is neither. An SVG is taken by its bytes only when its name says so, so a
 * text file holding one stays the text its name says.
 */
function pictureOf(named: string | null, bytes: Uint8Array): RowFileReading | null {
  const says = named !== null && PICTURE_NAMES.has(named);
  if (!says && bytes.length > MAX_IMAGE_FILE) return null;
  const header = readImageHeader(bytes);
  if (!header.ok) return says ? refused(header.message) : null;
  if (header.format === "svg" && !says) return null;
  const extension = heldExtension(IMAGE_EXTENSIONS[header.format]);
  if (extension === null) return null;
  return { ok: true, extension, width: header.width, height: header.height };
}

/**
 * What kind of file a row is given, by its bytes and its name, or why it is refused: a file past
 * 100 MB, a picture its header refuses (past 30 MB or 32 megapixels, or damaged), a kind the
 * vault does not keep, or bytes that are not the kind its name says.
 */
export function readRowFile(name: string, bytes: Uint8Array): RowFileReading {
  // A caller outside TypeScript can hand over anything, and only bytes are a file's content.
  if (!(bytes instanceof Uint8Array)) return refused("This file could not be read");
  if (bytes.length > MAX_ROW_FILE_BYTES) {
    return refused("Larger than 100 MB, the most a row's file may be");
  }
  // The strict checks run first (#1665): a polyglot, a PDF that does not start where one starts,
  // broken video boxes, JSON past its limits and an SVG that runs anything are refused by name.
  // An empty text or BIN file is still a file, so only bytes are checked.
  const strict = bytes.length === 0 ? null : checkFile(bytes, typeof name === "string" ? name : "");
  if (strict !== null && !strict.ok) return refused(strict.message);
  if (strict?.ok === true && strict.type === "text/html") {
    return refused("A row does not hold web pages");
  }
  const named = typeof name === "string" ? namedExtension(name) : null;
  const picture = pictureOf(named, bytes);
  if (picture !== null) return picture;
  const extension = heldExtension(named);
  if (extension === null) {
    return refused(
      named === null
        ? `A row holds ${ROW_FILE_KIND_WORDS}; this file's name says no kind`
        : `A row holds ${ROW_FILE_KIND_WORDS}, not .${named.slice(0, 16)} files`,
    );
  }
  if (!holdsKind(extension, bytes)) {
    return refused(`This file is not the ${KIND_NAMES[extension]} its name says`);
  }
  return { ok: true, extension };
}

/**
 * Control characters, zero-width characters and the bidirectional controls that can disguise a
 * name (`photo` then a right-to-left override then `gnp.exe`), as code point ranges.
 */
const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  [0x0, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
];

/**
 * Every character in HIDDEN_RANGES, which no file's name keeps.
 */
const HIDDEN = new RegExp(
  `[${
    HIDDEN_RANGES.map(([first, last]) =>
      `${String.fromCodePoint(first)}-${String.fromCodePoint(last)}`
    ).join("")
  }]`,
  "g",
);

/**
 * The last part of a path, after its last slash or backslash.
 */
function baseName(name: string): string {
  return name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
}

/**
 * At most `most` code units of `text`, never ending on half of a character written as two.
 */
function wholeUnits(text: string, most: number): string {
  if (text.length <= most) return text;
  const last = text.charCodeAt(most - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? most - 1 : most);
}

/**
 * The name a row shows a file under: the last part of the name it came in under, its hidden
 * characters taken out, the dots and spaces Windows drops from its ends dropped, and cut to
 * `MAX_FILE_NAME` with its extension kept; `File.<extension>` when nothing is left.
 */
export function rowFileName(given: string, extension: TableFileExtension): string {
  // Folders, streams, refused characters, devices and look-alike dots go first (#1665).
  const cleaned = cleanFileName(typeof given === "string" ? given.toWellFormed() : "");
  const plain = (cleaned === "file" ? "" : baseName(cleaned)).replace(HIDDEN, "")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  if (plain === "") return `File.${extension}`;
  if (plain.length <= MAX_FILE_NAME) return plain;
  const dot = plain.lastIndexOf(".");
  const ending = dot > 0 && plain.length - dot <= 17 ? plain.slice(dot) : "";
  return `${
    wholeUnits(plain.slice(0, plain.length - ending.length), MAX_FILE_NAME - ending.length)
  }${ending}`;
}

/**
 * Why `name` cannot be a row's file's name, or undefined when it can: one with a hidden
 * character, a slash or a backslash in it, or nothing but dots and spaces.
 */
export function rowFileNameProblem(name: string): string | undefined {
  if (new RegExp(HIDDEN.source).test(name)) {
    return "must not hold control, zero-width or direction characters";
  }
  if (/[\\/]/.test(name)) return "must not hold a slash or a backslash";
  if (/^[\s.]*$/.test(name)) return "must hold more than dots and spaces";
  return undefined;
}

/**
 * The name a row's file is saved under by default: its own, with its ending made its blob's
 * kind when the two differ (a picture named `scan.pdf` is saved as `scan.png`), and `_` before a
 * name Windows keeps for a device.
 */
export function savedFileName(name: string, asset: string): string {
  const extension = rowFileExtension(asset) ?? "bin";
  const named = namedExtension(name);
  const dot = baseName(name).lastIndexOf(".");
  const stem = named === null ? baseName(name) : baseName(name).slice(0, dot);
  const saved = named === extension ? baseName(name) : `${stem}.${extension}`;
  return isDeviceName(saved) ? `_${saved}` : saved;
}

/**
 * Why a row's file cannot be saved outside the vault as `fileName`, or undefined when it can:
 * a name that does not end in the file's own extension (`.jpeg` is a JPEG's too), so a file is
 * never saved as a kind it is not, or a name Windows keeps for a device.
 */
export function savedFileNameProblem(fileName: string, asset: string): string | undefined {
  const extension = rowFileExtension(asset);
  if (extension === null) return "names no row file";
  if (namedExtension(fileName) !== extension) return `must end in .${extension}, the file's kind`;
  if (isDeviceName(fileName)) return "is a name Windows keeps for a device";
  return undefined;
}
