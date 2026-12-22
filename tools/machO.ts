/**
 * @module
 * The lowest macOS version a program says it runs on, read from its Mach-O load commands (#3932).
 * `deno desktop` writes `LSMinimumSystemVersion` in a bundle's `Info.plist` as 10.15, while the
 * runtime library inside is built for 12.0 (read from the published 0.35.3 zips: `libruntime.dylib`
 * `LC_BUILD_VERSION` minos 12.0, `laufey_webview` 11.0 on Apple silicon and 10.15 on Intel), so the
 * plist promised a Mac the app cannot start on. The packager now takes the highest minimum its
 * binaries state (`tools/packageMac.ts`), so the promise cannot drift from what ships.
 *
 * A Mach-O file is either one program (a thin file: a header, then load commands) or a universal
 * file (a fat header listing one thin program for each processor). Only the headers are read, never
 * the whole file, since the runtime library is hundreds of megabytes.
 */
import { FormatError } from "@notorious/validation/errors";

/**
 * Where the bytes of a file are read from: its size and a way to read a stretch of it.
 */
export interface MachOSource {
  /**
   * The file's size in bytes.
   */
  readonly size: number;
  /**
   * Reads `length` bytes from `offset`; fewer when the file ends first.
   */
  read(offset: number, length: number): Uint8Array;
}

/**
 * A source over bytes already in memory.
 */
export function bytesSource(bytes: Uint8Array): MachOSource {
  return {
    size: bytes.length,
    read: (offset, length) => bytes.subarray(offset, Math.min(bytes.length, offset + length)),
  };
}

/**
 * A source over a file on disk, read a stretch at a time. The file stays open until `close`.
 */
export interface FileMachOSource extends MachOSource, Disposable {}

/**
 * Opens a file as a source. The caller disposes it (`using`) when done.
 */
export function fileSource(path: string): FileMachOSource {
  const file = Deno.openSync(path, { read: true });
  const size = file.statSync().size;
  return {
    size,
    read: (offset, length) => {
      file.seekSync(offset, Deno.SeekMode.Start);
      const buffer = new Uint8Array(Math.max(0, Math.min(length, size - offset)));
      let filled = 0;
      while (filled < buffer.length) {
        const count = file.readSync(buffer.subarray(filled));
        if (count === null) break;
        filled += count;
      }
      return buffer.subarray(0, filled);
    },
    [Symbol.dispose]: () => file.close(),
  };
}

const FAT_MAGIC = 0xcafebabe;
const FAT_MAGIC_64 = 0xcafebabf;
const THIN_MAGIC_32 = 0xfeedface;
const THIN_MAGIC_64 = 0xfeedfacf;
const LC_VERSION_MIN_MACOSX = 0x24;
const LC_BUILD_VERSION = 0x32;
const PLATFORM_MACOS = 1;

/**
 * The most programs a universal file may list. Java class files start with the same four bytes as
 * a universal file; their next number is a version far above this, so they read as not Mach-O.
 */
const MAXIMUM_SLICES = 16;

/**
 * The most load command bytes read from one program: real ones are a few kilobytes.
 */
const MAXIMUM_COMMANDS_BYTES = 1 << 20;

/**
 * A macOS version as its three parts.
 */
export interface MacVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

/**
 * A version packed as Mach-O writes it: `xxxx.yy.zz` in one 32 bit number.
 */
export function unpackVersion(packed: number): MacVersion {
  return { major: packed >>> 16, minor: (packed >>> 8) & 0xff, patch: packed & 0xff };
}

/**
 * Whether version `one` is higher than `other`.
 */
export function isHigher(one: MacVersion, other: MacVersion): boolean {
  if (one.major !== other.major) return one.major > other.major;
  if (one.minor !== other.minor) return one.minor > other.minor;
  return one.patch > other.patch;
}

/**
 * A version as text: `12.0`, or `12.0.1` when it has a patch part.
 */
export function versionText(version: MacVersion): string {
  const base = `${version.major}.${version.minor}`;
  return version.patch === 0 ? base : `${base}.${version.patch}`;
}

/**
 * Throws the error for a Mach-O file that is cut short or says something impossible.
 */
function damaged(what: string): never {
  throw new FormatError({ message: `the Mach-O file is damaged: ${what}` });
}

/**
 * Reads `length` bytes at `offset` as a view, refusing a file that ends first.
 */
function view(source: MachOSource, offset: number, length: number, what: string): DataView {
  if (offset < 0 || offset + length > source.size) damaged(`${what} lies outside the file`);
  const bytes = source.read(offset, length);
  if (bytes.length < length) damaged(`${what} is cut short`);
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * The highest minimum macOS version among one thin program's load commands, or null when it
 * states none for macOS.
 */
function thinMinimum(source: MachOSource, start: number, wide: boolean): MacVersion | null {
  const headerSize = wide ? 32 : 28;
  const header = view(source, start, headerSize, "the header");
  const commandCount = header.getUint32(16, true);
  const commandBytes = header.getUint32(20, true);
  if (commandBytes > MAXIMUM_COMMANDS_BYTES || commandCount * 8 > commandBytes) {
    damaged("the load commands are larger than they can be");
  }
  const commands = view(source, start + headerSize, commandBytes, "the load commands");
  let highest: MacVersion | null = null;
  let at = 0;
  for (let index = 0; index < commandCount; index++) {
    if (at + 8 > commandBytes) damaged("a load command is cut short");
    const kind = commands.getUint32(at, true);
    const size = commands.getUint32(at + 4, true);
    if (size < 8 || size % 4 !== 0 || at + size > commandBytes) damaged("a load command's size");
    const found = commandMinimum(commands, at, kind, size);
    if (found !== null && (highest === null || isHigher(found, highest))) highest = found;
    at += size;
  }
  return highest;
}

/**
 * The macOS minimum one load command states, or null when it is another kind of command or names
 * another platform.
 */
function commandMinimum(
  commands: DataView,
  at: number,
  kind: number,
  size: number,
): MacVersion | null {
  if (kind === LC_BUILD_VERSION) {
    if (size < 24) damaged("a build version command is too small");
    return commands.getUint32(at + 8, true) === PLATFORM_MACOS
      ? unpackVersion(commands.getUint32(at + 12, true))
      : null;
  }
  if (kind === LC_VERSION_MIN_MACOSX) {
    if (size < 16) damaged("a version minimum command is too small");
    return unpackVersion(commands.getUint32(at + 8, true));
  }
  return null;
}

/**
 * The start and size of each program a universal file lists. Throws on a table that is cut short
 * or points outside the file.
 */
function slices(source: MachOSource, wide: boolean): number[] {
  const head = view(source, 0, 8, "the universal header");
  const count = head.getUint32(4, false);
  if (count === 0 || count > MAXIMUM_SLICES) return [];
  const entrySize = wide ? 32 : 20;
  const table = view(source, 8, count * entrySize, "the universal table");
  const starts: number[] = [];
  for (let index = 0; index < count; index++) {
    const at = index * entrySize;
    const offset = wide
      ? Number(table.getBigUint64(at + 8, false))
      : table.getUint32(at + 8, false);
    const size = wide
      ? Number(table.getBigUint64(at + 16, false))
      : table.getUint32(at + 12, false);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || size < 28) {
      damaged("a universal table entry");
    }
    if (offset + size > source.size) damaged("a program lies outside the file");
    starts.push(offset);
  }
  return starts;
}

/**
 * The lowest macOS version a Mach-O file says it runs on: the highest minimum among its programs
 * (a universal file holds one for each processor) and their load commands. Answers null for a file
 * that is not Mach-O (a script, a picture) or states no macOS minimum, and throws a `FormatError`
 * for one that starts like Mach-O and is cut short or says something impossible.
 */
export function machOMinimum(source: MachOSource): MacVersion | null {
  if (source.size < 8) return null;
  const magic = view(source, 0, 4, "the magic number");
  const big = magic.getUint32(0, false);
  const little = magic.getUint32(0, true);
  const starts = big === FAT_MAGIC || big === FAT_MAGIC_64
    ? slices(source, big === FAT_MAGIC_64)
    : little === THIN_MAGIC_64 || little === THIN_MAGIC_32
    ? [0]
    : [];
  let highest: MacVersion | null = null;
  for (const start of starts) {
    const inner = view(source, start, 4, "a program's magic number").getUint32(0, true);
    if (inner !== THIN_MAGIC_64 && inner !== THIN_MAGIC_32) damaged("a program is not Mach-O");
    const found = thinMinimum(source, start, inner === THIN_MAGIC_64);
    if (found !== null && (highest === null || isHigher(found, highest))) highest = found;
  }
  return highest;
}
