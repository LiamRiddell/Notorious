/**
 * @module
 * Writes a ZIP archive in memory, for the Windows and macOS downloads (tools/packageWindows.ts,
 * tools/packageMac.ts). An entry may carry Unix permission bits, which the macOS app needs for its
 * launcher; an entry without them is written exactly as before. Each
 * entry is compressed with deflate through the platform's `CompressionStream`, or stored when
 * deflate does not make it smaller. Every entry carries the same fixed time, 1 January 1980,
 * so the same files always make the same archive byte for byte, and the checksum published
 * beside it can be checked against a fresh build. Names are UTF-8 and checked before anything
 * is written: no folder escapes, no absolute paths, no backslashes, no control characters and
 * no duplicates. The archive has no ZIP64 records, so an entry or archive past 4 GiB is refused.
 */
import { ArgumentError, LimitExceededError } from "@notorious/validation/errors";

/**
 * One file to put in an archive.
 */
export interface ZipEntry {
  /**
   * The path inside the archive, with forward slashes, such as `notorious.exe`.
   */
  readonly name: string;
  /**
   * The file's bytes.
   */
  readonly content: Uint8Array<ArrayBuffer>;
  /**
   * The file's Unix permission bits, such as `0o755` for a program. When set, the entry is
   * recorded as made on a Unix computer with a regular file's type and these bits, which unzip,
   * Archive Utility and `ditto` read back, so a program unpacks executable. When left out the
   * entry carries no permissions, as the Windows download's entries do.
   */
  readonly mode?: number;
}

/**
 * The largest size, in bytes, an entry or the archive may have without ZIP64 records.
 */
export const MAX_ZIP_SIZE = 0xffff_ffff;

/**
 * The most entries an archive may hold without ZIP64 records.
 */
export const MAX_ZIP_ENTRIES = 0xffff;

/**
 * The longest entry name accepted, in UTF-8 bytes.
 */
export const MAX_ENTRY_NAME_LENGTH = 255;

/**
 * The compression methods ZIP names: stored as is, or deflated.
 */
const STORED = 0;
const DEFLATED = 8;

/**
 * The MS-DOS date for 1 January 1980, the earliest a ZIP entry can carry: the year since
 * 1980 in the top seven bits, then the month and the day. The time is midnight, zero.
 */
const FIXED_DATE = (0 << 9) | (1 << 5) | 1;
const FIXED_TIME = 0;

/**
 * The "version made by" host byte for a Unix computer, which makes a reader take the external
 * attributes as a Unix file type and permissions.
 */
const UNIX_HOST = 3;

/**
 * The file type bits of a regular file, in the Unix mode that sits in the attributes' top half.
 */
const REGULAR_FILE = 0o100000;

/**
 * The permission bits a ZIP entry may carry: the nine read, write and execute bits and the three
 * special ones.
 */
const MAX_MODE = 0o7777;

/**
 * Bit 11 of the general-purpose flags: the entry's name is UTF-8.
 */
const UTF8_NAME_FLAG = 0x0800;

/**
 * Version 2.0 of the ZIP format, the first with deflate and folders, needed to read every entry.
 */
const ZIP_VERSION = 20;

/**
 * The CRC-32 table for the polynomial ZIP uses (0xEDB88320, reflected).
 */
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let value = i;
    for (let k = 0; k < 8; k++) value = value & 1 ? 0xedb8_8320 ^ (value >>> 1) : value >>> 1;
    table[i] = value >>> 0;
  }
  return table;
})();

/**
 * The CRC-32 of some bytes, as ZIP records it for each entry.
 */
export function crc32(bytes: Uint8Array): number {
  let value = 0xffff_ffff;
  for (const byte of bytes) value = (CRC_TABLE[(value ^ byte) & 0xff] ?? 0) ^ (value >>> 8);
  return (value ^ 0xffff_ffff) >>> 0;
}

/**
 * Why an entry name cannot go in an archive, or undefined when it can. A name that could
 * write outside the folder it is unpacked into, or that two tools would read differently, is
 * refused rather than cleaned, so the caller sees the mistake.
 */
export function entryNameProblem(name: string): string | undefined {
  if (name === "") return "an entry name is empty";
  if (new TextEncoder().encode(name).length > MAX_ENTRY_NAME_LENGTH) {
    return `${name.slice(0, 40)}...: an entry name is longer than ${MAX_ENTRY_NAME_LENGTH} bytes`;
  }
  // Control characters (including NUL) and the characters Windows refuses in a file name.
  const control = [...name].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });
  if (control || /[<>:"|?*]/.test(name)) {
    return `${JSON.stringify(name)}: an entry name holds a character Windows refuses`;
  }
  // A lone surrogate would be written as U+FFFD, a name other than the one asked for; an
  // invisible format character (a zero-width space, a right-to-left override) would show a
  // name other than the one stored.
  if (!name.isWellFormed() || /\p{Cf}/u.test(name)) {
    return `${JSON.stringify(name)}: an entry name holds an invisible or broken character`;
  }
  if (name.includes("\\")) return `${name}: an entry name uses a backslash`;
  if (name.startsWith("/")) return `${name}: an entry name is absolute`;
  const parts = name.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return `${name}: an entry name has an empty, "." or ".." part`;
  }
  if (parts.some((part) => /[ .]$/.test(part))) {
    return `${name}: an entry name has a part ending in a space or a dot`;
  }
  return undefined;
}

/**
 * Deflates bytes with the platform's raw deflate, the stream ZIP's method 8 holds.
 */
async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * One entry ready to write: its name in UTF-8, its checksum and the bytes stored for it.
 */
interface PreparedEntry {
  readonly name: Uint8Array;
  readonly crc: number;
  readonly method: number;
  readonly size: number;
  readonly stored: Uint8Array<ArrayBuffer>;
  readonly mode: number | undefined;
}

/**
 * Compresses an entry, keeping the smaller of its deflated and its plain bytes.
 */
async function prepare(entry: ZipEntry): Promise<PreparedEntry> {
  const deflated = await deflate(entry.content);
  const smaller = deflated.length < entry.content.length;
  return {
    name: new TextEncoder().encode(entry.name),
    crc: crc32(entry.content),
    method: smaller ? DEFLATED : STORED,
    size: entry.content.length,
    stored: smaller ? deflated : entry.content,
    mode: entry.mode,
  };
}

/**
 * True when a number is a whole set of Unix permission bits.
 */
function inModeRange(mode: number): boolean {
  return mode >= 0 && mode <= MAX_MODE;
}

/**
 * Checks every entry's name, size and that no two names match, ignoring case as Windows
 * does, before any compression starts. Throws naming the first problem.
 */
function checkEntries(entries: readonly ZipEntry[]): void {
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new LimitExceededError({
      message: `an archive holds at most ${MAX_ZIP_ENTRIES} entries`,
    });
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    const problem = entryNameProblem(entry.name);
    if (problem !== undefined) throw new ArgumentError({ message: problem });
    const folded = entry.name.toLowerCase();
    if (seen.has(folded)) {
      throw new ArgumentError({ message: `${entry.name}: two entries have this name` });
    }
    seen.add(folded);
    if (entry.mode !== undefined && !(Number.isInteger(entry.mode) && inModeRange(entry.mode))) {
      throw new ArgumentError({ message: `${entry.name}: an entry's mode is not a Unix mode` });
    }
    if (entry.content.length > MAX_ZIP_SIZE) {
      throw new LimitExceededError({ message: `${entry.name}: an entry is larger than 4 GiB` });
    }
  }
}

/**
 * The fields a local header and a central directory record share, from the version needed
 * to the name's length: 26 bytes.
 */
function writeSharedFields(view: DataView, at: number, entry: PreparedEntry): void {
  view.setUint16(at, ZIP_VERSION, true);
  view.setUint16(at + 2, UTF8_NAME_FLAG, true);
  view.setUint16(at + 4, entry.method, true);
  view.setUint16(at + 6, FIXED_TIME, true);
  view.setUint16(at + 8, FIXED_DATE, true);
  view.setUint32(at + 10, entry.crc, true);
  view.setUint32(at + 14, entry.stored.length, true);
  view.setUint32(at + 18, entry.size, true);
  view.setUint16(at + 22, entry.name.length, true);
  view.setUint16(at + 24, 0, true);
}

/**
 * The local header written before an entry's bytes: a signature, the shared fields, the name.
 */
function localHeader(entry: PreparedEntry): Uint8Array {
  const bytes = new Uint8Array(30 + entry.name.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x0403_4b50, true);
  writeSharedFields(view, 4, entry);
  bytes.set(entry.name, 30);
  return bytes;
}

/**
 * The central directory record for an entry whose local header starts at `offset`.
 */
function centralRecord(entry: PreparedEntry, offset: number): Uint8Array {
  const bytes = new Uint8Array(46 + entry.name.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x0201_4b50, true);
  // A Unix entry says so in the high byte of "version made by" and keeps its type and
  // permissions in the top half of the external attributes.
  const madeBy = entry.mode === undefined ? ZIP_VERSION : (UNIX_HOST << 8) | ZIP_VERSION;
  view.setUint16(4, madeBy, true);
  writeSharedFields(view, 6, entry);
  // The comment length, disk number and internal attributes stay zero.
  if (entry.mode !== undefined) view.setUint32(38, ((REGULAR_FILE | entry.mode) << 16) >>> 0, true);
  view.setUint32(42, offset, true);
  bytes.set(entry.name, 46);
  return bytes;
}

/**
 * The end of central directory record: how many entries, and where their directory is.
 */
function endRecord(count: number, directorySize: number, directoryOffset: number): Uint8Array {
  const bytes = new Uint8Array(22);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x0605_4b50, true);
  view.setUint16(8, count, true);
  view.setUint16(10, count, true);
  view.setUint32(12, directorySize, true);
  view.setUint32(16, directoryOffset, true);
  return bytes;
}

/**
 * Joins byte arrays into one.
 */
function concatenate(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const joined = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/**
 * Writes the entries, in the order given, into one ZIP archive. Throws before writing when a
 * name is unsafe or repeated, or when an entry or the archive would pass 4 GiB.
 */
export async function zipArchive(entries: readonly ZipEntry[]): Promise<Uint8Array<ArrayBuffer>> {
  checkEntries(entries);
  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;

  // Each entry is its local header and its bytes; the directory records where each starts.
  for (const entry of entries) {
    const prepared = await prepare(entry);
    const header = localHeader(prepared);
    directory.push(centralRecord(prepared, offset));
    body.push(header, prepared.stored);
    offset += header.length + prepared.stored.length;
    if (offset > MAX_ZIP_SIZE) {
      throw new LimitExceededError({ message: "the archive is larger than 4 GiB" });
    }
  }

  const directoryBytes = concatenate(directory);
  if (offset + directoryBytes.length > MAX_ZIP_SIZE) {
    throw new LimitExceededError({ message: "the archive is larger than 4 GiB" });
  }
  return concatenate([
    ...body,
    directoryBytes,
    endRecord(entries.length, directoryBytes.length, offset),
  ]);
}
