/**
 * @module
 * Reads a ZIP archive held in memory, for the signed artifact SignPath returns
 * (tools/signPath.ts, ADR-0346). The archive comes from outside, so every number in it is checked
 * before it is trusted: the entry count, each entry's size against a limit and against what
 * inflating really produces (a zip bomb stops at its declared size), each checksum, and each
 * name through the same rules the writer applies (`entryNameProblem`), so an entry cannot reach
 * outside the folder it is extracted into. Encrypted entries, entries with ZIP64 records, folders
 * and duplicate names are refused. Methods 0 (stored) and 8 (deflate) are read, the two the
 * writer produces.
 */
import {
  ArgumentError,
  FormatError,
  LimitExceededError,
  NotSupportedError,
} from "@notorious/validation/errors";
import { crc32, entryNameProblem, type ZipEntry } from "./zipArchive.ts";

/**
 * What a reader accepts from an archive.
 */
export interface ZipLimits {
  /**
   * The most entries the archive may hold.
   */
  readonly maxEntries: number;
  /**
   * The most bytes one entry may hold once read.
   */
  readonly maxEntryBytes: number;
  /**
   * The most bytes all entries may hold together once read.
   */
  readonly maxTotalBytes: number;
}

/**
 * The signatures that open the records of an archive.
 */
const END_SIGNATURE = 0x0605_4b50;
const CENTRAL_SIGNATURE = 0x0201_4b50;
const LOCAL_SIGNATURE = 0x0403_4b50;

/**
 * The fixed sizes of the records, before their names, extra fields and comments.
 */
const END_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;

/**
 * The most a comment after the end record can hold, which bounds where the end record is looked for.
 */
const MAX_COMMENT = 0xffff;

/**
 * Bit 0 of the general-purpose flags: the entry is encrypted.
 */
const ENCRYPTED_FLAG = 0x0001;

/**
 * The compression methods read: stored as is, or raw deflate. Names are always read as UTF-8, and
 * a name that is not valid UTF-8 is refused.
 */
const STORED = 0;
const DEFLATED = 8;

/**
 * One entry as the central directory describes it.
 */
interface CentralRecord {
  readonly name: string;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
}

/**
 * Finds the end record by looking backward from the end of the archive.
 */
function findEndRecord(view: DataView): number {
  const earliest = Math.max(0, view.byteLength - END_SIZE - MAX_COMMENT);
  for (let at = view.byteLength - END_SIZE; at >= earliest; at--) {
    if (view.getUint32(at, true) === END_SIGNATURE) return at;
  }
  throw new FormatError({ message: "the archive has no end record" });
}

/**
 * Reads the central directory's records, checking each record's bounds, flags and name.
 */
function readCentralRecords(bytes: Uint8Array, limits: ZipLimits): CentralRecord[] {
  // The end record says where the central directory is; every number in it is checked first.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < END_SIZE) throw new FormatError({ message: "the archive is too short" });
  const end = findEndRecord(view);
  const count = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  const directoryOffset = view.getUint32(end + 16, true);
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0) {
    throw new NotSupportedError({ message: "the archive spans disks" });
  }
  if (count === 0xffff || directorySize === 0xffff_ffff || directoryOffset === 0xffff_ffff) {
    throw new NotSupportedError({ message: "the archive uses ZIP64 records" });
  }
  if (count > limits.maxEntries) {
    throw new LimitExceededError({
      message: `the archive holds more than ${limits.maxEntries} entries`,
    });
  }
  if (directoryOffset + directorySize > end) {
    throw new FormatError({ message: "the central directory lies outside the archive" });
  }
  const records: CentralRecord[] = [];
  let at = directoryOffset;
  for (let index = 0; index < count; index++) {
    const record = readCentralRecord(view, bytes, at, directoryOffset + directorySize);
    records.push(record.entry);
    at = record.next;
  }
  return records;
}

/**
 * Reads the central directory record at `at`, which must end before `limit`.
 */
function readCentralRecord(
  view: DataView,
  bytes: Uint8Array,
  at: number,
  limit: number,
): { entry: CentralRecord; next: number } {
  // A record that starts or ends outside the directory is malformed, never read past.
  if (at + CENTRAL_SIZE > limit || view.getUint32(at, true) !== CENTRAL_SIGNATURE) {
    throw new FormatError({ message: "a central directory record is malformed" });
  }
  const flags = view.getUint16(at + 8, true);
  const nameLength = view.getUint16(at + 28, true);
  const extraLength = view.getUint16(at + 30, true);
  const commentLength = view.getUint16(at + 32, true);
  const next = at + CENTRAL_SIZE + nameLength + extraLength + commentLength;
  if (next > limit) throw new FormatError({ message: "a central directory record is cut short" });
  if ((flags & ENCRYPTED_FLAG) !== 0) {
    throw new NotSupportedError({ message: "the archive holds an encrypted entry" });
  }
  const compressedSize = view.getUint32(at + 20, true);
  const size = view.getUint32(at + 24, true);
  const localOffset = view.getUint32(at + 42, true);
  if (compressedSize === 0xffff_ffff || size === 0xffff_ffff || localOffset === 0xffff_ffff) {
    throw new NotSupportedError({ message: "the archive uses ZIP64 records" });
  }
  const entry = {
    name: decodeName(bytes.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength)),
    method: view.getUint16(at + 10, true),
    crc: view.getUint32(at + 16, true),
    compressedSize,
    size,
    localOffset,
  };
  return { entry, next };
}

/**
 * Decodes an entry name as UTF-8 and applies the writer's rules to it. A folder entry (a name
 * ending in a slash) fails the rules, so a folder is refused.
 */
function decodeName(raw: Uint8Array): string {
  let name: string;
  try {
    name = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new FormatError({ message: "an entry name is not UTF-8", cause: error });
  }
  const problem = entryNameProblem(name);
  if (problem !== undefined) throw new ArgumentError({ message: `the archive holds ${problem}` });
  return name;
}

/**
 * The stored bytes of an entry, found through its local header.
 */
function storedBytes(bytes: Uint8Array, record: CentralRecord): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = record.localOffset;
  if (at + LOCAL_SIZE > bytes.length || view.getUint32(at, true) !== LOCAL_SIGNATURE) {
    throw new FormatError({ message: `${record.name}: its local header is malformed` });
  }
  const start = at + LOCAL_SIZE + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  if (start + record.compressedSize > bytes.length) {
    throw new FormatError({ message: `${record.name}: its data runs past the archive` });
  }
  return bytes.subarray(start, start + record.compressedSize);
}

/**
 * Inflates raw deflate data into exactly `size` bytes. Stops as soon as more than `size` bytes
 * come out, so an entry that lies about its size cannot fill the memory.
 */
async function inflate(
  stored: Uint8Array,
  size: number,
  name: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const copy = new Uint8Array(stored.length);
  copy.set(stored);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const output = new Uint8Array(size);
  let written = 0;
  try {
    for await (const chunk of stream) {
      if (written + chunk.length > size) {
        throw new FormatError({ message: `${name}: it inflates to more than its declared size` });
      }
      output.set(chunk, written);
      written += chunk.length;
    }
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new FormatError({ message: `${name}: its data is not valid deflate`, cause: error });
  }
  if (written !== size) {
    throw new FormatError({ message: `${name}: it inflates to fewer bytes than declared` });
  }
  return output;
}

/**
 * Reads one entry's bytes and checks them against the record's size and checksum.
 */
async function readEntry(
  bytes: Uint8Array,
  record: CentralRecord,
  limits: ZipLimits,
): Promise<ZipEntry> {
  // The declared size is checked against the limit before any byte is inflated.
  if (record.size > limits.maxEntryBytes) {
    throw new LimitExceededError({
      message: `${record.name}: it holds more than ${limits.maxEntryBytes} bytes`,
    });
  }
  const stored = storedBytes(bytes, record);
  let content: Uint8Array<ArrayBuffer>;
  if (record.method === STORED) {
    if (record.compressedSize !== record.size) {
      throw new FormatError({ message: `${record.name}: its stored size and size differ` });
    }
    content = new Uint8Array(stored.length);
    content.set(stored);
  } else if (record.method === DEFLATED) {
    content = await inflate(stored, record.size, record.name);
  } else {
    throw new NotSupportedError({
      message: `${record.name}: compression method ${record.method} is not read`,
    });
  }
  if (crc32(content) !== record.crc) {
    throw new FormatError({ message: `${record.name}: its checksum does not match` });
  }
  return { name: record.name, content };
}

/**
 * Reads every entry of an archive, in the order the central directory lists them. Throws a typed
 * error, and returns nothing, on any record that is malformed, over a limit, encrypted, a
 * duplicate, a folder, named outside its folder or whose bytes do not match its checksum.
 */
export async function readZip(
  archive: Uint8Array,
  limits: ZipLimits,
): Promise<ZipEntry[]> {
  const records = readCentralRecords(archive, limits);
  const seen = new Set<string>();
  let total = 0;
  const entries: ZipEntry[] = [];
  for (const record of records) {
    if (seen.has(record.name.toLowerCase())) {
      throw new FormatError({ message: `${record.name}: the archive holds the name twice` });
    }
    seen.add(record.name.toLowerCase());
    total += record.size;
    if (total > limits.maxTotalBytes) {
      throw new LimitExceededError({
        message: `the archive holds more than ${limits.maxTotalBytes} bytes`,
      });
    }
    entries.push(await readEntry(archive, record, limits));
  }
  return entries;
}
