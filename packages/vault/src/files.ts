/**
 * @module
 * The vault's file formats for changes and snapshots (docs/architecture/vault-format.md).
 *
 * A chunk file holds one replica's batch of edits to one document. Its header names the
 * replica and the chunk's number and carries the SHA-256 of the payload, so a truncated copy
 * (a sync still in progress), a file put in another replica's folder, or damaged bytes are
 * each caught by name before the payload reaches the CRDT. From chunk format 2 (vault format 3,
 * ADR-0404 §4) the header also lists the replica's earlier chunk numbers this one withdraws
 * (ADR-0408 §3) and ends with the replica's device signature over the header and the document's
 * folder, so a chunk copied into another document or another replica's folder does not verify.
 * From chunk format 3 (ADR-0444) the signed header also carries the replica's inventory: the
 * write-once files of the folder it vouches for, each by its name in the folder and its SHA-256,
 * so a `doc.json` the backend changed, or two devices that hold different ones, are caught.
 *
 * ```
 * magic "NTCH" | format 3 | 3 reserved | replica (26) | number | payload length | SHA-256 (32)
 * | withdrawn count (2) | withdrawn numbers (4 each)
 * | inventory count (2) | per entry: name length (2), name (UTF-8), SHA-256 (32)
 * | signature (64) | payload
 * ```
 *
 * A snapshot file holds a document's whole state and history, plus the chunks it covers per
 * replica, and is named by the SHA-256 of its bytes. Equal histories give equal bytes, so two
 * devices that compact the same changes write the same file and sync has nothing to merge.
 */
import { bytesToHex } from "@notorious/common";
import { FormatError } from "@notorious/validation/errors";

/**
 * The chunk format this build writes, and the newest it reads.
 */
export const CHUNK_FORMAT = 3;

/**
 * The oldest chunk format this build reads: format 2, which vault format 3 wrote before chunks
 * carried their signed inventory. Its header is the same without the inventory, which reads as
 * empty, so a vault made while format 3 was being built opens whole. Format 1, written before
 * vault format 3, is refused as `older_format`.
 */
export const OLDEST_CHUNK_FORMAT = 2;

/**
 * The snapshot format this build reads and writes.
 */
export const SNAPSHOT_FORMAT = 1;

const CHUNK_MAGIC = [0x4e, 0x54, 0x43, 0x48]; // "NTCH"
const SNAPSHOT_MAGIC = [0x4e, 0x54, 0x53, 0x4e]; // "NTSN"
const REPLICA = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The chunk header with nothing withdrawn and an empty inventory: magic, format, 3 reserved
 * bytes, replica (26), number, length, hash, the withdrawn count, the inventory count and the
 * signature.
 */
export const CHUNK_HEADER_BYTES = 4 + 4 + 26 + 4 + 4 + 32 + 2 + 2 + 64;

/**
 * The most entries one chunk's inventory holds.
 */
export const MAX_INVENTORY = 64;

/**
 * The names an inventory entry may give, relative to the document's folder: its `doc.json` and
 * its snapshots. Anything else is refused, so an entry never reaches outside its folder.
 */
const INVENTORY_NAME = /^(?:doc\.json|snapshots\/[0-9a-f]{64}\.snap)$/;

/**
 * One write-once file a replica vouches for: its name in the document's folder and the SHA-256
 * of its bytes, as lower-case hex.
 */
export interface InventoryEntry {
  readonly name: string;
  readonly sha256: string;
}

/**
 * Where the withdrawn count starts.
 */
const WITHDRAWN_AT = 74;

/**
 * The most chunk numbers one chunk withdraws.
 */
export const MAX_WITHDRAWN = 1_024;

/**
 * The bytes of a chunk's signature.
 */
const SIGNATURE_LENGTH = 64;
/**
 * The largest chunk payload: 64 MiB. A larger batch of edits is split.
 */
export const MAX_CHUNK_PAYLOAD = 64 * 1024 * 1024;
/**
 * The largest chunk number; files are named with six or more digits.
 */
export const MAX_CHUNK_NUMBER = 0xffff_ffff;
/**
 * The largest snapshot: 512 MiB.
 */
export const MAX_SNAPSHOT_BYTES = 512 * 1024 * 1024;

/**
 * Why a chunk or snapshot file was refused.
 */
export type FileProblem =
  | "truncated"
  | "bad_magic"
  | "newer_format"
  | "wrong_replica"
  | "wrong_number"
  | "hash_mismatch"
  | "too_large"
  | "bad_name"
  | "bad_coverage"
  | "bad_archive"
  | "missing"
  | "not_sealed"
  | "tampered"
  | "other_key"
  | "older_format"
  | "unsigned"
  | "unknown_signer"
  | "revoked_signer"
  | "bad_signature"
  | "foreign_peer"
  | "bad_inventory";

/**
 * A chunk or snapshot file that cannot be used, with the reason.
 */
export class VaultFileError extends FormatError {
  readonly problem: FileProblem;

  constructor(problem: FileProblem, message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "vault.file-unusable", message, context: { problem }, cause: options.cause });
    this.name = "VaultFileError";
    this.problem = problem;
  }
}

/**
 * The SHA-256 of some bytes, as lower-case hex.
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return bytesToHex(await sha256(bytes));
}

/**
 * The same bytes as a view the hashing API takes: over their own buffer when it is an ordinary
 * one, so nothing is copied, or as a copy when they sit in shared memory.
 */
export function digestible(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const { buffer } = bytes;
  return buffer instanceof ArrayBuffer
    ? new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
}

/**
 * The SHA-256 of some bytes.
 */
async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", digestible(bytes)));
}

/**
 * True when two runs of bytes are the same, taking the same time wherever they differ.
 */
export function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (const [index, byte] of left.entries()) difference |= byte ^ (right[index] ?? 0);
  return difference === 0;
}

function checkReplica(replica: unknown): string {
  if (typeof replica !== "string" || !REPLICA.test(replica)) {
    throw new VaultFileError("wrong_replica", "a replica id is a 26-character vault id");
  }
  return replica;
}

function checkNumber(number: unknown): number {
  if (
    typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 ||
    number > MAX_CHUNK_NUMBER
  ) {
    throw new VaultFileError("wrong_number", `a chunk number is 1 to ${MAX_CHUNK_NUMBER}`);
  }
  return number;
}

/**
 * The file name for a chunk number: six digits at least, so names sort in order.
 */
export function chunkName(number: number): string {
  return `${String(checkNumber(number)).padStart(6, "0")}.chg`;
}

/**
 * Reads a chunk number from its file name, or undefined when the name is not a chunk's.
 */
export function readChunkName(name: string): number | undefined {
  const match = /^(\d{6,10})\.chg$/.exec(name);
  if (match === null) return undefined;
  const number = Number(match[1]);
  if (number < 1 || number > MAX_CHUNK_NUMBER) return undefined;
  if (String(number).padStart(6, "0") !== match[1]) return undefined;
  return number;
}

/**
 * Signs a chunk's header for a document's folder with this device's key.
 */
export type ChunkSigner = (signed: Uint8Array) => Promise<Uint8Array>;

/**
 * What a chunk's signature covers: a prefix, the document's folder, then the header before the
 * signature.
 */
export function chunkSignedBytes(folder: string, header: Uint8Array): Uint8Array {
  // The prefix names the chunk's own format, the header's fifth byte, so a format 2 chunk's
  // signature (made over `notorious.chunk.2`) verifies as its writer made it. The header it covers
  // holds that byte, so a chunk relabeled with another format still fails.
  const format = header[4] ?? CHUNK_FORMAT;
  const prefix = new TextEncoder().encode(`notorious.chunk.${format}\n${folder}\n`);
  const out = new Uint8Array(prefix.byteLength + header.byteLength);
  out.set(prefix, 0);
  out.set(header, prefix.byteLength);
  return out;
}

/**
 * How a chunk is written: the document's folder its signature names, the signer (none where a
 * storage was opened without a device, the package's own tests, whose chunks carry an empty
 * signature that no ledger accepts), and this replica's earlier chunk numbers it withdraws.
 */
export interface ChunkWriting {
  readonly folder?: string;
  readonly signer?: ChunkSigner | null;
  readonly withdrawn?: readonly number[];
  /**
   * The write-once files of the folder this replica vouches for (ADR-0444).
   */
  readonly inventory?: readonly InventoryEntry[];
}

/**
 * Builds a chunk file.
 */
export async function encodeChunk(
  replica: string,
  number: number,
  payload: Uint8Array,
  writing: ChunkWriting = {},
): Promise<Uint8Array> {
  checkReplica(replica);
  checkNumber(number);
  if (payload.byteLength > MAX_CHUNK_PAYLOAD) {
    throw new VaultFileError("too_large", `a chunk holds at most ${MAX_CHUNK_PAYLOAD} bytes`);
  }
  // The header first, then the signature over it and the folder, then the payload.
  const withdrawn = checkWithdrawn(writing.withdrawn ?? [], number);
  const inventory = encodeInventory(writing.inventory ?? []);
  const inventoryAt = WITHDRAWN_AT + 2 + 4 * withdrawn.length;
  const headerLength = inventoryAt + inventory.byteLength;
  const out = new Uint8Array(headerLength + SIGNATURE_LENGTH + payload.byteLength);
  const view = new DataView(out.buffer);
  out.set(CHUNK_MAGIC, 0);
  out[4] = CHUNK_FORMAT;
  out.set(new TextEncoder().encode(replica), 8);
  view.setUint32(34, number);
  view.setUint32(38, payload.byteLength);
  out.set(await sha256(payload), 42);
  view.setUint16(WITHDRAWN_AT, withdrawn.length);
  for (const [index, earlier] of withdrawn.entries()) {
    view.setUint32(WITHDRAWN_AT + 2 + 4 * index, earlier);
  }
  out.set(inventory, inventoryAt);
  const signer = writing.signer ?? null;
  if (signer !== null) {
    const signed = chunkSignedBytes(writing.folder ?? "", out.subarray(0, headerLength));
    out.set(await signer(signed), headerLength);
  }
  out.set(payload, headerLength + SIGNATURE_LENGTH);
  return out;
}

/**
 * An inventory's bytes: its count, then each entry's name length, name and hash, in name order.
 * More than `MAX_INVENTORY` entries, a name outside the folder's write-once files, one named
 * twice or a hash that is not 64 hex digits is refused.
 */
function encodeInventory(entries: readonly InventoryEntry[]): Uint8Array {
  // One entry per name, in name order, so equal inventories give equal bytes.
  const sorted = [...entries].sort((left, right) => left.name < right.name ? -1 : 1);
  const names = new Set(sorted.map((entry) => entry.name));
  if (sorted.length > MAX_INVENTORY || names.size !== sorted.length) {
    throw new VaultFileError(
      "bad_inventory",
      `an inventory names at most ${MAX_INVENTORY} files, each once`,
    );
  }
  // Each entry checked and encoded, then laid out after the count.
  const encoder = new TextEncoder();
  const parts = sorted.map((entry) => {
    if (!INVENTORY_NAME.test(entry.name) || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
      throw new VaultFileError(
        "bad_inventory",
        "an inventory entry names no write-once file of its folder",
      );
    }
    return { name: encoder.encode(entry.name), hash: hexBytes(entry.sha256) };
  });
  const out = new Uint8Array(
    2 + parts.reduce((sum, part) => sum + 2 + part.name.byteLength + 32, 0),
  );
  const view = new DataView(out.buffer);
  view.setUint16(0, parts.length);
  let at = 2;
  for (const part of parts) {
    view.setUint16(at, part.name.byteLength);
    out.set(part.name, at + 2);
    out.set(part.hash, at + 2 + part.name.byteLength);
    at += 2 + part.name.byteLength + 32;
  }
  return out;
}

/**
 * Reads the inventory that starts at `at`, refusing one that runs past the header's bytes, names
 * a file outside the folder's write-once files or names one twice. Answers the entries and where
 * the signature starts.
 */
function decodeInventory(
  bytes: Uint8Array,
  at: number,
): { entries: InventoryEntry[]; end: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < at + 2) {
    throw new VaultFileError("truncated", "the chunk is shorter than its header");
  }
  const count = view.getUint16(at);
  if (count > MAX_INVENTORY) {
    throw new VaultFileError(
      "bad_inventory",
      "the chunk's inventory names more files than any may",
    );
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: InventoryEntry[] = [];
  let next = at + 2;
  for (let index = 0; index < count; index++) {
    // Each entry's length is read before its name, and both checked against the bytes there.
    const length = next + 2 <= bytes.byteLength ? view.getUint16(next) : -1;
    if (length < 0 || length > 128 || next + 2 + length + 32 > bytes.byteLength) {
      throw new VaultFileError("truncated", "the chunk's inventory runs past its bytes");
    }
    const name = readInventoryName(decoder, bytes.subarray(next + 2, next + 2 + length));
    if (entries.some((entry) => entry.name === name)) {
      throw new VaultFileError("bad_inventory", "the chunk's inventory names a file twice");
    }
    entries.push({
      name,
      sha256: bytesToHex(bytes.subarray(next + 2 + length, next + 2 + length + 32)),
    });
    next += 2 + length + 32;
  }
  return { entries, end: next };
}

function readInventoryName(decoder: TextDecoder, bytes: Uint8Array): string {
  let name: string;
  try {
    name = decoder.decode(bytes);
  } catch (error) {
    throw new VaultFileError("bad_inventory", "an inventory entry's name is not text", {
      cause: error,
    });
  }
  if (!INVENTORY_NAME.test(name)) {
    throw new VaultFileError(
      "bad_inventory",
      "an inventory entry names no write-once file of its folder",
    );
  }
  return name;
}

function hexBytes(hex: string): Uint8Array {
  return Uint8Array.from(
    { length: hex.length / 2 },
    (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16),
  );
}

/**
 * Chunk numbers a chunk may withdraw: distinct, before its own, at most `MAX_WITHDRAWN`.
 */
function checkWithdrawn(withdrawn: readonly number[], number: number): number[] {
  const numbers = [...new Set(withdrawn.map(checkNumber))].sort((left, right) => left - right);
  if (numbers.length > MAX_WITHDRAWN || numbers.some((earlier) => earlier >= number)) {
    throw new VaultFileError(
      "wrong_number",
      `a chunk withdraws at most ${MAX_WITHDRAWN} of its replica's earlier chunks`,
    );
  }
  return numbers;
}

/**
 * A chunk file read and checked against its place and hash, its signature still to check.
 */
export interface ChunkFile {
  readonly payload: Uint8Array;
  /**
   * The header before the signature, which the signature covers with the folder.
   */
  readonly header: Uint8Array;
  readonly signature: Uint8Array;
  readonly withdrawn: readonly number[];
  /**
   * The write-once files of the folder the replica vouches for (ADR-0444).
   */
  readonly inventory: readonly InventoryEntry[];
}

/**
 * Reads a chunk file found at `<replica folder>/<number>.chg`, checking that it says it
 * belongs there and that its payload is whole and unchanged. Returns the payload.
 */
export async function decodeChunk(
  bytes: Uint8Array,
  expected: { replica: string; number: number },
): Promise<Uint8Array> {
  return (await readChunkFile(bytes, expected)).payload;
}

/**
 * Reads a chunk file as `decodeChunk` does, keeping its header, signature and withdrawn numbers.
 * A chunk of format 2, written before its replica's inventory was signed into it, is read with an
 * empty inventory; one written before vault format 3 (format 1) is refused as `older_format`.
 */
export async function readChunkFile(
  bytes: Uint8Array,
  expected: { replica: string; number: number },
): Promise<ChunkFile> {
  // The fixed header, then the list of withdrawn numbers, then the payload against its hash.
  const { view, format } = checkChunkHead(bytes, expected);
  const count = view.getUint16(WITHDRAWN_AT);
  if (count > MAX_WITHDRAWN) {
    throw new VaultFileError("wrong_number", "the chunk withdraws more chunks than any may");
  }
  const afterWithdrawn = WITHDRAWN_AT + 2 + 4 * count;
  const inventory = format < 3 ? { entries: [], end: afterWithdrawn } : decodeInventory(
    bytes,
    afterWithdrawn,
  );
  const headerLength = inventory.end;
  if (bytes.byteLength < headerLength + SIGNATURE_LENGTH) {
    throw new VaultFileError("truncated", "the chunk is shorter than its header");
  }
  const withdrawn: number[] = [];
  for (let index = 0; index < count; index++) {
    withdrawn.push(view.getUint32(WITHDRAWN_AT + 2 + 4 * index));
  }
  if (withdrawn.some((earlier) => earlier < 1 || earlier >= expected.number)) {
    throw new VaultFileError("wrong_number", "the chunk withdraws a number that is not before it");
  }
  const start = headerLength + SIGNATURE_LENGTH;
  const length = view.getUint32(38);
  if (bytes.byteLength < start + length) {
    throw new VaultFileError("truncated", "the chunk is shorter than its header says");
  }
  if (bytes.byteLength > start + length) {
    throw new VaultFileError("hash_mismatch", "the chunk has bytes after its payload");
  }
  const payload = bytes.subarray(start);
  if (!equalBytes(await sha256(payload), bytes.subarray(42, 74))) {
    throw new VaultFileError("hash_mismatch", "the chunk's bytes do not match its hash");
  }
  return {
    payload,
    header: bytes.subarray(0, headerLength),
    signature: bytes.subarray(headerLength, start),
    withdrawn,
    inventory: inventory.entries,
  };
}

/**
 * Checks a chunk's fixed header field by field, so a refusal names the first thing that is wrong.
 */
function checkChunkHead(
  bytes: Uint8Array,
  expected: { replica: string; number: number },
): { readonly view: DataView; readonly format: number } {
  // Each field in the order it is laid out, so a refusal names the first that is wrong. A format 2
  // header is two bytes shorter, with no inventory count.
  if (bytes.byteLength < CHUNK_HEADER_BYTES - 2) {
    throw new VaultFileError("truncated", "the chunk is shorter than its header");
  }
  if (CHUNK_MAGIC.some((byte, i) => bytes[i] !== byte)) {
    throw new VaultFileError("bad_magic", "not a Notorious chunk file");
  }
  const chunkFormat = bytes[4] ?? 0;
  if (chunkFormat > CHUNK_FORMAT) {
    throw new VaultFileError(
      "newer_format",
      `chunk format ${chunkFormat} was written by a newer Notorious; this version reads ${CHUNK_FORMAT}`,
    );
  }
  if (chunkFormat < OLDEST_CHUNK_FORMAT) {
    throw new VaultFileError(
      "older_format",
      `chunk format ${chunkFormat} is from before vault format 3`,
    );
  }
  if (chunkFormat === CHUNK_FORMAT && bytes.byteLength < CHUNK_HEADER_BYTES) {
    throw new VaultFileError("truncated", "the chunk is shorter than its header");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const replica = new TextDecoder().decode(bytes.subarray(8, 34));
  if (replica !== expected.replica || !REPLICA.test(replica)) {
    throw new VaultFileError(
      "wrong_replica",
      "the chunk names a different replica from the folder it is in",
    );
  }
  if (view.getUint32(34) !== expected.number) {
    throw new VaultFileError("wrong_number", "the chunk's number does not match its file name");
  }
  if (view.getUint32(38) > MAX_CHUNK_PAYLOAD) {
    throw new VaultFileError("too_large", "the chunk says it is larger than any chunk may be");
  }
  return { view, format: chunkFormat };
}

/**
 * Which chunks a snapshot covers: for each replica, its chunks 1 to n.
 */
export type Coverage = ReadonlyMap<string, number>;

function encodeCoverage(coverage: Coverage): Uint8Array {
  const entries = [...coverage.entries()]
    .map(([replica, number]) => [checkReplica(replica), checkNumber(number)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return new TextEncoder().encode(JSON.stringify(entries));
}

function decodeCoverage(bytes: Uint8Array): Map<string, number> {
  let value: unknown;
  // Bytes that are not UTF-8 JSON are refused with what failed as the cause.
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    throw new VaultFileError("bad_coverage", "the snapshot's coverage is not readable", {
      cause: error,
    });
  }
  if (!Array.isArray(value) || value.length > 100_000) {
    throw new VaultFileError("bad_coverage", "the snapshot's coverage is not a list");
  }
  const out = new Map<string, number>();
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw new VaultFileError("bad_coverage", "a coverage entry is not a replica and a number");
    }
    const [replica, number] = entry;
    // Each entry is a replica id and a chunk number, checked as a chunk's name checks them.
    try {
      out.set(checkReplica(replica), checkNumber(number));
    } catch (error) {
      throw new VaultFileError("bad_coverage", "a coverage entry is not a replica and a number", {
        cause: error,
      });
    }
  }
  return out;
}

/**
 * A snapshot file and its name.
 */
export interface EncodedSnapshot {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/**
 * Builds a snapshot file: magic, format, 3 reserved bytes, coverage length, coverage, state.
 */
export async function encodeSnapshot(
  coverage: Coverage,
  state: Uint8Array,
): Promise<EncodedSnapshot> {
  const cover = encodeCoverage(coverage);
  const total = 12 + cover.byteLength + state.byteLength;
  if (total > MAX_SNAPSHOT_BYTES) {
    throw new VaultFileError("too_large", `a snapshot is at most ${MAX_SNAPSHOT_BYTES} bytes`);
  }
  const out = new Uint8Array(total);
  out.set(SNAPSHOT_MAGIC, 0);
  out[4] = SNAPSHOT_FORMAT;
  new DataView(out.buffer).setUint32(8, cover.byteLength);
  out.set(cover, 12);
  out.set(state, 12 + cover.byteLength);
  return { name: `${await sha256Hex(out)}.snap`, bytes: out };
}

/**
 * Reads a snapshot file, checking its bytes against the hash in its name.
 */
export async function decodeSnapshot(
  bytes: Uint8Array,
  name: string,
): Promise<{ coverage: Map<string, number>; state: Uint8Array }> {
  const match = /^([0-9a-f]{64})\.snap$/.exec(name);
  if (match === null) throw new VaultFileError("bad_name", "not a snapshot file name");
  if (bytes.byteLength > MAX_SNAPSHOT_BYTES) {
    throw new VaultFileError("too_large", "the snapshot is larger than any snapshot may be");
  }
  if (await sha256Hex(bytes) !== match[1]) {
    throw new VaultFileError("hash_mismatch", "the snapshot's bytes do not match its name");
  }
  if (bytes.byteLength < 12) throw new VaultFileError("truncated", "the snapshot is too short");
  // The name's hash is checked before the header, so a half-synced file is refused early.
  if (SNAPSHOT_MAGIC.some((byte, i) => bytes[i] !== byte)) {
    throw new VaultFileError("bad_magic", "not a Notorious snapshot file");
  }
  const snapshotFormat = bytes[4] ?? 0;
  if (snapshotFormat > SNAPSHOT_FORMAT) {
    throw new VaultFileError(
      "newer_format",
      `snapshot format ${snapshotFormat} was written by a newer Notorious; this version reads ${SNAPSHOT_FORMAT}`,
    );
  }
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8);
  if (12 + length > bytes.byteLength) {
    throw new VaultFileError("truncated", "the snapshot is shorter than its header says");
  }
  return {
    coverage: decodeCoverage(bytes.subarray(12, 12 + length)),
    state: bytes.subarray(12 + length),
  };
}

/**
 * The name of a device's signature beside a snapshot (ADR-0404 §4): the snapshot keeps its
 * content-addressed name and the same bytes on every device, and each device that writes it adds
 * `snapshots/<hash>.<replica>.sig`, the 64 bytes of its signature.
 */
export function snapshotSignatureName(snapshotName: string, replica: string): string {
  const match = SNAPSHOT_FILE.exec(snapshotName);
  if (match === null) throw new VaultFileError("bad_name", "not a snapshot file name");
  return `${match[1]}.${checkReplica(replica)}.sig`;
}

/**
 * The snapshot and the device a signature file's name gives, or null when it is not one.
 */
export function readSnapshotSignatureName(
  name: string,
): { readonly snapshot: string; readonly replica: string } | null {
  const match = SIGNATURE_FILE.exec(name);
  return match === null ? null : { snapshot: `${match[1]}.snap`, replica: match[2] ?? "" };
}

/**
 * What a snapshot's signature covers: a prefix, the document's folder and the snapshot's name.
 */
export function snapshotSignedBytes(folder: string, snapshotName: string): Uint8Array {
  return new TextEncoder().encode(
    `notorious.snapshot.${SNAPSHOT_FORMAT}\n${folder}\n${snapshotName}`,
  );
}

const SNAPSHOT_FILE = /^([0-9a-f]{64})\.snap$/;
const SIGNATURE_FILE = /^([0-9a-f]{64})\.([0-9A-HJKMNP-TV-Z]{26})\.sig$/;
