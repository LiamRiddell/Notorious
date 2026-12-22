/**
 * @module
 * Sealed files: AES-256-GCM over a file's bytes, used by an encrypted vault for its own files
 * (#1483, ADR-0339) and by sync for the files it sends to a backend (#1423, ADR-0333). The sealing
 * lives here, below both, so the vault and sync share one format and neither depends on the other.
 *
 * A sealed file has a fresh 96-bit nonce for every file, and its header and its vault path bound
 * in as associated data, so a copy moved to another name, cut short, lengthened or changed by one
 * bit is refused by name and never opened. One 32-byte key serves a vault for three purposes
 * (`KeyPurpose`): its files, its sync and its device caches. Each purpose derives its own AES key
 * with HKDF-SHA256 under its own salt and label, so a file sealed for one purpose never opens under
 * another. Each header carries eight bytes derived from the key for that purpose, so a file sealed
 * with another key reads as that, not as damage. The 32 bytes are kept in the operating system's
 * key store and never in a vault (#1461).
 *
 * ```
 * offset  bytes  field
 *      0      4  magic "NTSE"
 *      4      1  format (1)
 *      5      3  reserved, zero
 *      8      8  key check: HKDF of the key, info per purpose (sync: "notorious sync key check 1")
 *     16      8  length of the file's bytes, big-endian
 *     24     12  nonce
 *     36      n  ciphertext of the file's bytes
 *   36+n     16  GCM tag, over the header and the vault path as associated data
 * ```
 */
import { bytesToHex, sameBytes } from "@notorious/common";
import { ArgumentError, FormatError, UnauthorizedError } from "@notorious/validation/errors";

/**
 * The format of a sealed file this build writes and reads.
 */
export const SEALED_FORMAT = 1;

/**
 * The bytes of a vault's key: 256 bits.
 */
export const SEALING_KEY_BYTES = 32;

/**
 * The bytes of a sealed file's header, before its ciphertext.
 */
export const SEALED_HEADER_BYTES = 36;

/**
 * The bytes of the GCM tag after the ciphertext.
 */
const TAG_BYTES = 16;

/**
 * How many bytes sealing adds to a file: its header and its tag.
 */
export const SEALED_OVERHEAD_BYTES = SEALED_HEADER_BYTES + TAG_BYTES;

const MAGIC = [0x4e, 0x54, 0x53, 0x45]; // "NTSE"
const KEY_CHECK_BYTES = 8;
const NONCE_BYTES = 12;
const KEY_CHECK_OFFSET = 8;
const LENGTH_OFFSET = 16;
const NONCE_OFFSET = 24;
const ENCODER = new TextEncoder();

/**
 * What a key is used for. One 32-byte key serves a vault for all three, and each purpose derives
 * its own AES key and key check, so a file sealed for one never opens under another.
 */
export type KeyPurpose = "files" | "sync" | "caches";

/**
 * How one purpose derives its keys: the HKDF salt, the labels of the file key and the key check,
 * the codes its refusals carry and where its files are, for a message. The sync row keeps the exact
 * bytes sync has sealed with since #1423, so every file already on a backend still opens.
 */
interface PurposeLabels {
  readonly salt: Uint8Array<ArrayBuffer>;
  readonly fileKey: Uint8Array<ArrayBuffer>;
  readonly check: Uint8Array<ArrayBuffer>;
  readonly fileCode: "sync.file-refused" | "vault.sealed-refused";
  readonly keyCode: "sync.key-refused" | "vault.key-refused";
  readonly where: string;
}

const PURPOSES: Readonly<Record<KeyPurpose, PurposeLabels>> = Object.freeze({
  sync: {
    salt: ENCODER.encode("notorious vault sync"),
    fileKey: ENCODER.encode("notorious sync file key 1"),
    check: ENCODER.encode("notorious sync key check 1"),
    fileCode: "sync.file-refused",
    keyCode: "sync.key-refused",
    where: "on the backend",
  },
  files: {
    salt: ENCODER.encode("notorious vault files"),
    fileKey: ENCODER.encode("notorious vault file key 1"),
    check: ENCODER.encode("notorious vault file key check 1"),
    fileCode: "vault.sealed-refused",
    keyCode: "vault.key-refused",
    where: "in the vault",
  },
  caches: {
    salt: ENCODER.encode("notorious vault caches"),
    fileKey: ENCODER.encode("notorious cache file key 1"),
    check: ENCODER.encode("notorious cache key check 1"),
    fileCode: "vault.sealed-refused",
    keyCode: "vault.key-refused",
    where: "in this device's cache",
  },
});

/**
 * The labels of `purpose`; a purpose that is none of the three (a prototype name, a look-alike)
 * is refused by name.
 */
function labelsOf(purpose: unknown): PurposeLabels {
  if (purpose === "files") return PURPOSES.files;
  if (purpose === "sync") return PURPOSES.sync;
  if (purpose === "caches") return PURPOSES.caches;
  throw new ArgumentError({ message: "a key is for files, sync or caches" });
}

/**
 * Why a file was refused.
 */
export type SealedFileProblem = "not_sealed" | "newer_format" | "truncated" | "tampered";

/**
 * A copy of a vault file that cannot be opened as the file it is named: not a sealed file, sealed
 * in a newer format, shorter than its header says (cut short partway), or failing its check
 * (changed after it was sealed, lengthened, or moved from another name). It is never imported or
 * read, and the message names the file. A backend's copy carries `sync.file-refused`; a file of an
 * encrypted vault or of a device cache carries `vault.sealed-refused`.
 */
export class SealedFileError extends FormatError {
  readonly problem: SealedFileProblem;
  /**
   * The vault path of the file refused.
   */
  readonly path: string;

  constructor(
    problem: SealedFileProblem,
    path: string,
    message: string,
    purpose: KeyPurpose = "sync",
  ) {
    const labels = labelsOf(purpose);
    super({
      code: labels.fileCode,
      message: `${path} ${labels.where} was refused: ${message}`,
      context: { problem },
    });
    this.name = "SealedFileError";
    this.problem = problem;
    this.path = path;
  }
}

/**
 * Why a key was refused.
 */
export type SealKeyProblem = "not_a_key" | "other_key";

/**
 * A key that is not one (the wrong length, or every byte the same), or a file sealed with another
 * key. Nothing is sent to a backend sealed with another key, so one device with the wrong key never
 * mixes its files into a vault it cannot read; and a vault whose files were sealed with another
 * key is refused by name, never opened as empty. The message never holds the key.
 */
export class SealKeyError extends UnauthorizedError {
  readonly problem: SealKeyProblem;

  constructor(problem: SealKeyProblem, message: string, purpose: KeyPurpose = "sync") {
    super({ code: labelsOf(purpose).keyCode, message, context: { problem } });
    this.name = "SealKeyError";
    this.problem = problem;
  }
}

/**
 * Bytes in a fresh `ArrayBuffer`, the shape Web Crypto takes.
 */
function ownBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

/**
 * A vault's key for one purpose, ready to seal and open files: the AES-GCM key derived from it and
 * its key check. The 32 bytes it was made from are not kept.
 */
export class SealingKey {
  /**
   * Eight bytes derived from the key, written in every sealed file's header: a file whose check
   * differs was sealed with another key (or for another purpose).
   */
  readonly check: Uint8Array;
  /**
   * What this key seals for.
   */
  readonly purpose: KeyPurpose;
  readonly #key: CryptoKey;

  private constructor(key: CryptoKey, check: Uint8Array, purpose: KeyPurpose) {
    this.#key = key;
    this.check = check;
    this.purpose = purpose;
  }

  /**
   * Makes a key for `purpose` from the vault key's 32 bytes. Throws `SealKeyError` (`not_a_key`)
   * for any other length, and for bytes that are all one value, which only a broken source of keys
   * gives.
   */
  static async from(bytes: unknown, purpose: KeyPurpose): Promise<SealingKey> {
    const labels = labelsOf(purpose);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== SEALING_KEY_BYTES) {
      throw new SealKeyError("not_a_key", `a key is ${SEALING_KEY_BYTES} bytes`, purpose);
    }
    if (bytes.every((byte) => byte === bytes[0])) {
      throw new SealKeyError("not_a_key", "a key's bytes are never all the same", purpose);
    }
    // One HKDF base is made from the 32 bytes; the file key and the key check each come out of it
    // under the purpose's own salt and label, so neither can stand in for the other.
    const base = await crypto.subtle.importKey("raw", ownBytes(bytes), "HKDF", false, [
      "deriveKey",
      "deriveBits",
    ]);
    const key = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: labels.salt, info: labels.fileKey },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const check = await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: labels.salt, info: labels.check },
      base,
      KEY_CHECK_BYTES * 8,
    );
    return new SealingKey(key, new Uint8Array(check), purpose);
  }

  /**
   * The key check as hex, for a sync record or a manifest to say which key it was made with.
   */
  get checkHex(): string {
    return bytesToHex(this.check);
  }

  /**
   * Seals a file's bytes for the vault path `path`.
   */
  async seal(path: string, bytes: Uint8Array): Promise<Uint8Array> {
    if (!(bytes instanceof Uint8Array)) {
      throw new ArgumentError({ message: "a file is bytes", context: { argument: "bytes" } });
    }
    const header = new Uint8Array(SEALED_HEADER_BYTES);
    header.set(MAGIC, 0);
    header[4] = SEALED_FORMAT;
    header.set(this.check, KEY_CHECK_OFFSET);
    new DataView(header.buffer).setBigUint64(LENGTH_OFFSET, BigInt(bytes.byteLength));
    header.set(crypto.getRandomValues(new Uint8Array(NONCE_BYTES)), NONCE_OFFSET);
    const sealed = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: header.slice(NONCE_OFFSET), additionalData: bound(header, path) },
      this.#key,
      ownBytes(bytes),
    );
    const out = new Uint8Array(SEALED_HEADER_BYTES + sealed.byteLength);
    out.set(header, 0);
    out.set(new Uint8Array(sealed), SEALED_HEADER_BYTES);
    return out;
  }

  /**
   * Opens the sealed copy of the file at `path` and answers its bytes. Throws `SealedFileError`
   * naming the file when it is not a sealed file, is newer, was cut short or fails its check, and
   * `SealKeyError` (`other_key`) when it was sealed with another key.
   */
  async open(path: string, sealed: Uint8Array): Promise<Uint8Array> {
    const header = readHeader(path, sealed, this.purpose);
    if (!sameBytes(header.subarray(KEY_CHECK_OFFSET, LENGTH_OFFSET), this.check)) {
      throw new SealKeyError(
        "other_key",
        `${path} ${labelsOf(this.purpose).where} was sealed with another key; this device's key ` +
          `is not the one that sealed it`,
        this.purpose,
      );
    }
    checkLength(path, header, sealed.byteLength, this.purpose);
    try {
      const opened = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: header.slice(NONCE_OFFSET), additionalData: bound(header, path) },
        this.#key,
        ownBytes(sealed.subarray(SEALED_HEADER_BYTES)),
      );
      return new Uint8Array(opened);
    } catch (error) {
      // Web Crypto says a failed check with an OperationError, and nothing else it throws here
      // is a refusal of the file.
      if (!(error instanceof DOMException) || error.name !== "OperationError") throw error;
      throw new SealedFileError(
        "tampered",
        path,
        "it was changed after it was sealed, or sealed for another file",
        this.purpose,
      );
    }
  }
}

/**
 * The associated data a file is sealed with: its header, then its vault path.
 */
function bound(header: Uint8Array, path: string): Uint8Array<ArrayBuffer> {
  const name = ENCODER.encode(path);
  const data = new Uint8Array(header.byteLength + name.byteLength);
  data.set(header, 0);
  data.set(name, header.byteLength);
  return data;
}

/**
 * The header of a sealed file, checked for its magic and format.
 */
function readHeader(path: string, sealed: Uint8Array, purpose: KeyPurpose): Uint8Array {
  if (!(sealed instanceof Uint8Array)) {
    throw new ArgumentError({ message: "a sealed file is bytes", context: { argument: "sealed" } });
  }
  const magicSeen = sealed.subarray(0, MAGIC.length);
  if (MAGIC.some((byte, i) => i < magicSeen.byteLength && magicSeen[i] !== byte)) {
    throw new SealedFileError("not_sealed", path, "it is not a file this app sealed", purpose);
  }
  if (sealed.byteLength < SEALED_OVERHEAD_BYTES) {
    throw new SealedFileError("truncated", path, "it is shorter than any sealed file", purpose);
  }
  const format = sealed[4] ?? 0;
  if (format > SEALED_FORMAT) {
    throw new SealedFileError(
      "newer_format",
      path,
      `it was sealed in format ${format}, newer than this build reads`,
      purpose,
    );
  }
  if (format < 1 || sealed[5] !== 0 || sealed[6] !== 0 || sealed[7] !== 0) {
    throw new SealedFileError("not_sealed", path, "its header is not a sealed file's", purpose);
  }
  return sealed.subarray(0, SEALED_HEADER_BYTES);
}

/**
 * Checks that the file is as long as its header says: shorter is a file cut short partway (a
 * half-written upload a backend kept), longer is a file someone added to.
 */
function checkLength(path: string, header: Uint8Array, total: number, purpose: KeyPurpose): void {
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const declared = view.getBigUint64(LENGTH_OFFSET);
  const expected = declared + BigInt(SEALED_OVERHEAD_BYTES);
  if (BigInt(total) < expected) {
    throw new SealedFileError("truncated", path, `it was cut short at ${total} bytes`, purpose);
  }
  if (BigInt(total) > expected) {
    throw new SealedFileError("tampered", path, "it is longer than it was sealed", purpose);
  }
}

/**
 * Makes the 32 bytes of a new vault key, from the platform's secure random source. They are kept
 * in the key store, never in a vault, and every device that syncs the vault needs the same.
 */
export function newKeyBytes(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SEALING_KEY_BYTES));
}

/**
 * True when `bytes` start as a sealed file does, whatever key sealed them: what tells a folder of
 * sealed files from one of plain files before any key is in hand (ADR-0404 §1).
 */
export function isSealedBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= MAGIC.length && MAGIC.every((byte, index) => bytes[index] === byte);
}
