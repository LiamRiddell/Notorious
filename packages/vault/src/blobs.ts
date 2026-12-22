/**
 * @module
 * Blobs: images and other files on boards, stored once per vault under the SHA-256 of their
 * bytes (`blobs/<sha256>.<ext>`), so the same picture pasted twice costs its size once, and any
 * copy can be checked for damage by hashing it again.
 */
import { bytesToHex, randomHex } from "@notorious/common";
import { FormatError } from "@notorious/validation/errors";
import { check, oneOf } from "@notorious/validation";
import { digestible, sha256Hex } from "./files.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  STORAGE_ERRORS,
  StorageExistsError,
  StorageMissingError,
  type VaultStorage,
} from "@notorious/storage";

/**
 * The file types a blob may have, by extension.
 */
export const BLOB_EXTENSIONS = [
  "png",
  "jpg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "svg",
  "pdf",
  "mp4",
  "webm",
  "mp3",
  "wav",
  "csv",
  "txt",
  "json",
  "bin",
] as const;
/**
 * A blob's extension.
 */
export type BlobExtension = (typeof BLOB_EXTENSIONS)[number];

/**
 * The largest blob: 1 GiB.
 */
export const MAX_BLOB_FILE = 1024 * 1024 * 1024;

/**
 * Why a blob was refused.
 */
export type BlobProblem =
  | "bad_name"
  | "bad_extension"
  | "not_bytes"
  | "too_large"
  | "hash_mismatch";

/**
 * A blob that cannot be stored or read, with the reason.
 */
export class BlobError extends FormatError {
  readonly problem: BlobProblem;

  constructor(problem: BlobProblem, message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "vault.blob-refused", message, context: { problem }, cause: options.cause });
    this.name = "BlobError";
    this.problem = problem;
  }
}

const NAME = /^([0-9a-f]{64})\.([a-z0-9]{1,8})$/;

/**
 * A blob's extension: one of the kinds of file a vault keeps.
 */
const EXTENSION = oneOf(BLOB_EXTENSIONS);

/**
 * Reads an extension, or throws a `bad_extension` BlobError listing the ones a blob may have.
 */
export function checkExtension(extension: unknown): BlobExtension {
  const read = check(EXTENSION, extension);
  if (!read.ok) {
    throw new BlobError("bad_extension", `a blob is one of ${BLOB_EXTENSIONS.join(", ")}`);
  }
  return read.value;
}

/**
 * What a damaged blob's copy has between its name and a random ending.
 */
export const DAMAGED_MARK = ".damaged-";

/**
 * Repairs in progress, by vault storage and blob name, so two puts of the same bytes never set
 * aside each other's good copy.
 */
const REPAIRS = new WeakMap<VaultStorage, Map<string, Promise<void>>>();

/**
 * Keeps a damaged copy's bytes under a new name beside it (`<name>.damaged-<random>`) and then
 * removes it from the real name, so the real name is free for a good copy to be written once.
 * Storage has no rename (ADR-0333): a copy written before the removal keeps the damaged bytes
 * whole and never changed (#1119). Answers the new name.
 */
async function setAside(
  storage: VaultStorage,
  path: string,
  bytes: Uint8Array,
): Promise<string> {
  const aside = `${path}${DAMAGED_MARK}${randomHex(6)}`;
  await storage.create(aside, bytes);
  try {
    await storage.remove(path);
  } catch (error) {
    // The fence refused the removal (a link stands at the name): the copy this repair just
    // wrote goes again, so a refused repair leaves the vault as it found it.
    await storage.remove(aside).catch((removal: unknown) =>
      loggedFallback(removal, false, "vault-worker", ...STORAGE_ERRORS)
    );
    throw error;
  }
  return aside;
}

/**
 * Stores a blob and returns its name. Storing the same bytes again is free when the copy
 * already there is whole. A copy there that does not hash to its name (truncated, empty, rotted)
 * is set aside under a `.damaged-` name that readers never take for a blob, the good bytes are
 * written under the real name, and `onReplaced` hears where the damaged one went (#1119).
 */
export async function putBlob(
  storage: VaultStorage,
  bytes: Uint8Array,
  ext: string,
  onReplaced?: (aside: string) => void,
): Promise<string> {
  const extension = checkExtension(ext);
  // A caller outside TypeScript can hand over anything, and only bytes are a blob's content.
  if (!(bytes instanceof Uint8Array)) throw new BlobError("not_bytes", "a blob's content is bytes");
  if (bytes.byteLength > MAX_BLOB_FILE) {
    throw new BlobError("too_large", `a blob is at most ${MAX_BLOB_FILE} bytes`);
  }
  const name = `${await sha256Hex(bytes)}.${extension}`;
  try {
    await storage.create(`blobs/${name}`, bytes);
  } catch (error) {
    if (!(error instanceof StorageExistsError)) throw error;
    await keepWhole(storage, name, bytes, onReplaced);
  }
  return name;
}

/**
 * How a vault names its blobs (ADR-0404 §3): by the plain SHA-256 of their bytes in a plain vault,
 * and by an HMAC-SHA256 under a `names` purpose of the vault's key in an encrypted one, so nobody
 * without the key can test whether a vault holds a known file. Either way 64 hex digits.
 */
export interface BlobNamer {
  readonly keyed: boolean;
  /**
   * The name new bytes are stored under.
   */
  name(bytes: Uint8Array): Promise<string>;
  /**
   * Whether `bytes` belong under `name`: its own name, and while a vault is being encrypted in
   * place, a plain name a blob still has (ADR-0340, #2395).
   */
  matches(name: string, bytes: Uint8Array): Promise<boolean>;
}

/**
 * The plain vault's namer: the SHA-256 of the bytes.
 */
export const PLAIN_BLOB_NAMER: BlobNamer = Object.freeze({
  keyed: false,
  name: (bytes: Uint8Array) => sha256Hex(bytes),
  matches: async (name: string, bytes: Uint8Array) => await sha256Hex(bytes) === name,
});

/**
 * The HKDF salt and label of the `names` purpose, apart from the files, sync and caches purposes.
 */
const NAMES_SALT = new TextEncoder().encode("notorious vault names");
const NAMES_LABEL = new TextEncoder().encode("notorious names key 1");

/**
 * An encrypted vault's namer: HKDF-SHA256 of its 32-byte key under the `names` salt and label
 * gives an HMAC-SHA256 key that names each blob. The key bytes are not kept.
 */
export async function keyedBlobNamer(keyBytes: Uint8Array): Promise<BlobNamer> {
  const base = await crypto.subtle.importKey("raw", digestible(keyBytes), "HKDF", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: NAMES_SALT, info: NAMES_LABEL },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
  const name = async (bytes: Uint8Array) =>
    bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, digestible(bytes))));
  return Object.freeze({
    keyed: true,
    name,
    matches: async (named: string, bytes: Uint8Array) => await name(bytes) === named,
  });
}

/**
 * A vault's namer through its life as the vault turns encrypted in place (ADR-0340, #2395): plain
 * until the conversion begins, then keyed for every blob stored from that moment. A keyed vault
 * still reads a blob that has its plain name, which only a conversion leaves (one it could not
 * rename: its keyed name was taken by other bytes, or its bytes are damaged), so such an asset
 * reads as it did and no file is lost; it never names a new blob by it. A vault encrypted when it
 * opens starts keyed.
 */
export class SwitchingBlobNamer implements BlobNamer {
  #mode: "plain" | "converting" | "keyed";
  #keyedNamer: BlobNamer | null;

  constructor(keyed: BlobNamer | null = null) {
    this.#keyedNamer = keyed;
    this.#mode = keyed === null ? "plain" : "keyed";
  }

  get keyed(): boolean {
    return this.#mode === "keyed";
  }

  /**
   * The conversion has begun (or is carried on): new blobs are named by `keyed`, and plain names
   * still read.
   */
  converting(keyed: BlobNamer): void {
    this.#keyedNamer = keyed;
    this.#mode = "converting";
  }

  /**
   * The conversion is over: blobs are named keyed, and a plain name a conversion left still reads.
   */
  finish(): void {
    if (this.#keyedNamer !== null) this.#mode = "keyed";
  }

  name(bytes: Uint8Array): Promise<string> {
    return this.#mode === "plain" || this.#keyedNamer === null
      ? PLAIN_BLOB_NAMER.name(bytes)
      : this.#keyedNamer.name(bytes);
  }

  async matches(name: string, bytes: Uint8Array): Promise<boolean> {
    if (await PLAIN_BLOB_NAMER.matches(name, bytes)) return true;
    return this.#keyedNamer !== null && await this.#keyedNamer.matches(name, bytes);
  }
}

/**
 * The pattern of a blob named by its namer: 64 hex digits and no extension.
 */
export const NAMED_BLOB = /^[0-9a-f]{64}$/;

/**
 * Stores bytes once under the name `namer` gives them, `blobs/<64 hex>`, and answers the name.
 * The same bytes again write nothing when the copy there is whole; a damaged copy is set aside
 * and the good bytes written, as `putBlob` does.
 */
export async function putNamedBlob(
  storage: VaultStorage,
  bytes: Uint8Array,
  namer: BlobNamer,
  onReplaced?: (aside: string) => void,
): Promise<string> {
  if (!(bytes instanceof Uint8Array)) throw new BlobError("not_bytes", "a blob's content is bytes");
  if (bytes.byteLength > MAX_BLOB_FILE) {
    throw new BlobError("too_large", `a blob is at most ${MAX_BLOB_FILE} bytes`);
  }
  const name = await namer.name(bytes);
  try {
    await storage.create(`blobs/${name}`, bytes);
  } catch (error) {
    if (!(error instanceof StorageExistsError)) throw error;
    await keepWhole(storage, name, bytes, onReplaced, namer);
  }
  return name;
}

/**
 * Reads a blob named by `namer`, refusing a name that is not one and bytes that no longer match.
 */
export async function getNamedBlob(
  storage: VaultStorage,
  name: string,
  namer: BlobNamer,
): Promise<Uint8Array> {
  if (typeof name !== "string" || !NAMED_BLOB.test(name)) {
    throw new BlobError("bad_name", "not a blob name");
  }
  const bytes = await storage.read(`blobs/${name}`);
  if (!await namer.matches(name, bytes)) {
    throw new BlobError("hash_mismatch", "the blob's bytes do not match its name");
  }
  return bytes;
}

/**
 * Makes sure the file already named `name` holds `bytes`: leaves a whole one alone, otherwise
 * sets it aside and writes the good copy. Repairs of one blob run one after another, and each
 * looks again, so a copy another put just made good is never moved.
 */
async function keepWhole(
  storage: VaultStorage,
  name: string,
  bytes: Uint8Array,
  onReplaced: ((aside: string) => void) | undefined,
  namer: BlobNamer = PLAIN_BLOB_NAMER,
): Promise<void> {
  const repairs = REPAIRS.get(storage) ?? new Map<string, Promise<void>>();
  REPAIRS.set(storage, repairs);
  const earlier = repairs.get(name) ?? Promise.resolve();
  const repair = earlier.then(async () => {
    const dot = name.indexOf(".");
    const expected = dot < 0 ? name : name.slice(0, dot);
    let there: Uint8Array | null;
    try {
      there = await storage.read(`blobs/${name}`);
    } catch (error) {
      if (!(error instanceof StorageMissingError)) throw error;
      there = null;
    }
    if (there !== null && await namer.matches(expected, there)) return;
    // Step 1: set the damaged copy aside (a link or a folder is refused by the fence).
    const aside = there === null ? null : await setAside(storage, `blobs/${name}`, there);
    // Step 2: write the good bytes under the real name, once.
    try {
      await storage.create(`blobs/${name}`, bytes);
    } catch (error) {
      // A put that never met the damaged copy wrote the good bytes in the gap; that is enough.
      if (!(error instanceof StorageExistsError)) throw error;
      const now = await storage.read(`blobs/${name}`);
      if (!await namer.matches(expected, now)) throw error;
    }
    if (aside !== null) onReplaced?.(aside);
  });
  // The next repair of this blob waits for this one to settle, whatever its outcome; a failure
  // is this caller's, thrown to it below.
  const settled = Promise.allSettled([repair]).then(() => undefined);
  repairs.set(name, settled);
  try {
    await repair;
  } finally {
    if (repairs.get(name) === settled) repairs.delete(name);
  }
}

/**
 * Reads a blob by name, refusing one whose bytes no longer match the name.
 */
export async function getBlob(storage: VaultStorage, name: string): Promise<Uint8Array> {
  const match = typeof name === "string" ? NAME.exec(name) : null;
  if (match === null) throw new BlobError("bad_name", "not a blob name");
  checkExtension(match[2]);
  const bytes = await storage.read(`blobs/${name}`);
  if (await sha256Hex(bytes) !== match[1]) {
    throw new BlobError("hash_mismatch", "the blob's bytes do not match its name");
  }
  return bytes;
}
