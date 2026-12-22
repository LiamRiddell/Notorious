/**
 * @module
 * A gzipped tar archive in the POSIX ustar form, written by the repository itself for the Linux
 * download (#1578, ADR-0366), so the archive carries each file's mode (the launcher executable,
 * the rest readable) on any computer it is made on, Windows included, whose files have no modes.
 * Every entry carries the same fixed time, 1 January 1980 as the Windows zip does, and owner and
 * group 0 with no names, so the same files always make the same archive. Entries are streamed: a
 * file is read a chunk at a time into the gzip stream, never held whole.
 *
 * ```mermaid
 * flowchart LR
 *   Entries[folder and file entries] --> Names{name fits ustar<br/>and is safe?}
 *   Names -->|no| Refuse[ArgumentError]
 *   Names -->|yes| Blocks[header, content, padding to 512]
 *   Blocks --> End[two empty blocks]
 *   End --> Gzip[CompressionStream gzip] --> File[the .tar.gz]
 * ```
 */
import { ArgumentError, FormatError } from "@notorious/validation/errors";
import { entryNameProblem } from "./zipArchive.ts";

/**
 * The size of a tar block: every header, and every file padded to a whole number of them.
 */
export const TAR_BLOCK = 512;

/**
 * The longest name a ustar header holds without its prefix field, in bytes.
 */
export const MAX_TAR_NAME_LENGTH = 100;

/**
 * The largest file a ustar header's eleven octal digits can size: 8 GiB less one byte.
 */
export const MAX_TAR_FILE_SIZE = 0o77777777777;

/**
 * The fixed modification time every entry carries: 1 January 1980, in seconds since 1970.
 */
export const FIXED_TAR_TIME = 315_532_800;

/**
 * One entry of the archive: a folder, or a file whose bytes are read when it is written.
 */
export type TarEntry =
  | { readonly kind: "folder"; readonly name: string; readonly mode: number }
  | {
    readonly kind: "file";
    readonly name: string;
    readonly mode: number;
    /**
     * The file's size in bytes; the stream must give exactly this many.
     */
    readonly size: number;
    /**
     * Opens the file's bytes.
     */
    readonly open: () => Promise<ReadableStream<Uint8Array<ArrayBuffer>>>;
  };

/**
 * A file entry holding bytes already in memory.
 */
export function bytesEntry(name: string, mode: number, bytes: Uint8Array): TarEntry {
  return {
    kind: "file",
    name,
    mode,
    size: bytes.length,
    open: () => Promise.resolve(new Blob([new Uint8Array(bytes)]).stream()),
  };
}

/**
 * Why an entry cannot go in the archive, or undefined when it can: the name rules the zip writer
 * holds (no absolute path, no `..`, no backslash, no control or invisible character), plain
 * ASCII within the ustar name field, a mode of permission bits only, and a size a header holds.
 */
export function tarEntryProblem(entry: TarEntry): string | undefined {
  const named = entryNameProblem(entry.name);
  if (named !== undefined) return named;
  // A folder's header names it with a trailing slash, so the slash counts against the field.
  const length = entry.name.length + (entry.kind === "folder" ? 1 : 0);
  if (!/^[\x21-\x7e]+$/.test(entry.name) || length > MAX_TAR_NAME_LENGTH) {
    return `${
      JSON.stringify(entry.name.slice(0, 40))
    }: a tar entry name is plain ASCII with no spaces, at most ${MAX_TAR_NAME_LENGTH} bytes`;
  }
  if (!Number.isInteger(entry.mode) || entry.mode < 0 || entry.mode > 0o777) {
    return `${entry.name}: a mode holds permission bits only, 0 to 0o777`;
  }
  if (entry.kind === "file") {
    if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_TAR_FILE_SIZE) {
      return `${entry.name}: a file's size is a whole number of bytes under 8 GiB`;
    }
  }
  return undefined;
}

/**
 * Writes `value` in octal into `width - 1` digits and a closing NUL at `at` in `header`.
 */
function writeOctal(header: Uint8Array, at: number, width: number, value: number): void {
  const digits = value.toString(8).padStart(width - 1, "0");
  header.set(new TextEncoder().encode(digits), at);
  header[at + width - 1] = 0;
}

/**
 * The 512-byte ustar header for an entry already checked by `tarEntryProblem`.
 */
export function tarHeader(entry: TarEntry): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(TAR_BLOCK);
  const encoder = new TextEncoder();
  header.set(encoder.encode(entry.kind === "folder" ? `${entry.name}/` : entry.name), 0);
  writeOctal(header, 100, 8, entry.mode);
  writeOctal(header, 108, 8, 0); // owner
  writeOctal(header, 116, 8, 0); // group
  writeOctal(header, 124, 12, entry.kind === "file" ? entry.size : 0);
  writeOctal(header, 136, 12, FIXED_TAR_TIME);
  header[156] = entry.kind === "folder" ? 0x35 : 0x30; // "5" a folder, "0" a file
  header.set(encoder.encode("ustar\u000000"), 257);
  // The checksum is the sum of every byte with its own field read as eight spaces.
  header.fill(0x20, 148, 156);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.set(encoder.encode(sum.toString(8).padStart(6, "0")), 148);
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

/**
 * The zero bytes that pad `size` bytes to a whole number of blocks.
 */
function padding(size: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array((TAR_BLOCK - (size % TAR_BLOCK)) % TAR_BLOCK);
}

/**
 * Yields a file's bytes from its stream, refusing a file that gives more or fewer bytes than its
 * entry says, as one that changed while it was packed would.
 */
async function* fileChunks(
  entry: Extract<TarEntry, { kind: "file" }>,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  let written = 0;
  for await (const chunk of await entry.open()) {
    written += chunk.length;
    if (written > entry.size) break;
    yield chunk;
  }
  if (written !== entry.size) {
    throw new FormatError({
      message: `${entry.name} gave ${written} bytes where ${entry.size} were expected`,
      context: { expected: entry.size, written },
    });
  }
}

/**
 * The tar stream's blocks, in order: each entry's header, its bytes and their padding, then the
 * two empty blocks that end the archive.
 */
async function* tarBlocks(entries: readonly TarEntry[]): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  for (const entry of entries) {
    yield tarHeader(entry);
    if (entry.kind === "file") {
      yield* fileChunks(entry);
      yield padding(entry.size);
    }
  }
  yield new Uint8Array(TAR_BLOCK * 2);
}

/**
 * Checks every entry, then writes the gzipped archive into `output`. An entry that cannot go in,
 * or two with the same name, is refused with an `ArgumentError` before anything is written.
 */
export async function writeTarGz(
  entries: readonly TarEntry[],
  output: WritableStream<Uint8Array>,
): Promise<void> {
  const seen = new Set<string>();
  for (const entry of entries) {
    const problem = tarEntryProblem(entry);
    if (problem !== undefined) throw new ArgumentError({ message: problem });
    if (seen.has(entry.name)) {
      throw new ArgumentError({ message: `${entry.name}: an entry name appears twice` });
    }
    seen.add(entry.name);
  }
  await ReadableStream.from(tarBlocks(entries))
    .pipeThrough(new CompressionStream("gzip"))
    .pipeTo(output);
}
