/**
 * @module
 * The sealing storage (#1483, ADR-0339): a `VaultStorage` over any adapter that seals a file as it
 * is created and opens it as it is read, so an encrypted vault's folder holds only ciphertext under
 * the names the vault already gives its files (ids, numbers and hashes). The vault worker reads and
 * writes only through the storage interface, so it needs nothing else to work on an encrypted vault.
 *
 * Every file but the manifest (`notorious.json`) is sealed with the vault's key for files, with the
 * file's vault path bound in as associated data, so a sealed file moved to another name, cut short,
 * lengthened or changed by one bit is refused by name and is never read as the file it is named.
 * The manifest stays readable, since it says the vault is encrypted before any key is asked for.
 *
 * ```mermaid
 * flowchart LR
 *   Vault["Vault worker"] -->|"plain bytes"| Sealing["SealingStorage"]
 *   Sealing -->|"create: seal, bound to the path"| Inner["Any adapter"]
 *   Inner -->|"read: sealed bytes"| Sealing
 *   Sealing -->|"open, or refuse by name"| Vault
 *   Inner --> Disk[("Vault folder: ciphertext")]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";
import {
  SEALED_OVERHEAD_BYTES,
  SealedFileError,
  type SealingKey,
  SealKeyError,
} from "./sealedFile.ts";
import {
  MAX_FILE_BYTES,
  type OpenStorage,
  type StorageEntry,
  type StorageReach,
} from "./storage.ts";
import { StorageTooLargeError } from "./storageErrors.ts";
import { parseVaultPath } from "./vaultPath.ts";

/**
 * The one file an encrypted vault keeps in the clear: its manifest, at the vault's root, which says
 * the vault is encrypted and holds the key check, never the key.
 */
export const UNSEALED_FILE = "notorious.json";

/**
 * The largest file the storage under a sealing storage must take for it to carry a file of
 * `plainBytes`: the file and what sealing adds.
 */
export function sealedLimit(plainBytes: number = MAX_FILE_BYTES): number {
  return plainBytes + SEALED_OVERHEAD_BYTES;
}

/**
 * How a sealing storage is made.
 */
export interface SealingOptions {
  /**
   * The largest file it takes or gives, before sealing; `MAX_FILE_BYTES` when left out. The
   * storage under it must be opened with `sealedLimit` of this.
   */
  readonly maxFileBytes?: number;
  /**
   * Makes the error a refused file is thrown as, from the refusal: the vault turns a refusal into
   * the error it already treats a damaged file as. The refusal itself is thrown when left out.
   */
  readonly refuse?: (refusal: SealedFileError | SealKeyError) => Error;
}

/**
 * A vault's storage that seals every file but the manifest. It is made over another storage with
 * `SealingStorage.over`, and answers `OpenStorage` so it stands wherever that does.
 */
export class SealingStorage implements OpenStorage {
  readonly #inner: OpenStorage;
  readonly #key: SealingKey;
  readonly #maxFileBytes: number;
  readonly #refuse: (refusal: SealedFileError | SealKeyError) => Error;

  private constructor(inner: OpenStorage, key: SealingKey, options: SealingOptions) {
    this.#inner = inner;
    this.#key = key;
    this.#maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
    this.#refuse = options.refuse ?? ((refusal) => refusal);
  }

  /**
   * Makes the storage that seals what it creates and opens what it reads over `inner`, with the
   * vault's key for files. A key made for another purpose is refused, so a key for sync or caches
   * never stands in for the vault's.
   */
  static over(inner: OpenStorage, key: SealingKey, options: SealingOptions = {}): SealingStorage {
    if (key.purpose !== "files") {
      throw new ArgumentError({
        message: "an encrypted vault's files are sealed with the key for files",
        context: { argument: "key" },
      });
    }
    return new SealingStorage(inner, key, options);
  }

  /**
   * Lists a folder as the storage under it does; the names are the ids the vault already gives its
   * files, which sealing leaves alone.
   */
  list(folder: string): Promise<readonly StorageEntry[]> {
    return this.#inner.list(folder);
  }

  /**
   * Reads a file and opens it. A file that is not sealed, was cut short, changed, moved from
   * another name or sealed with another key is refused by name and never answered.
   */
  async read(path: string): Promise<Uint8Array> {
    const name = parseVaultPath(path).join("/");
    const stored = await this.#inner.read(name);
    if (name === UNSEALED_FILE) return stored;
    try {
      return await this.#key.open(name, stored);
    } catch (error) {
      if (error instanceof SealedFileError || error instanceof SealKeyError) {
        throw this.#refuse(error);
      }
      throw error;
    }
  }

  /**
   * Seals a file and creates it, whole or not at all, as the storage under it does. A file past the
   * limit is refused before it is sealed.
   */
  async create(path: string, data: Uint8Array): Promise<void> {
    const name = parseVaultPath(path).join("/");
    // A caller outside TypeScript can hand over anything, and only bytes are a file's content.
    if (!(data instanceof Uint8Array)) {
      throw new ArgumentError({
        message: "a file's content is bytes",
        context: { argument: "data" },
      });
    }
    if (data.byteLength > this.#maxFileBytes) {
      throw new StorageTooLargeError(name, data.byteLength, this.#maxFileBytes);
    }
    if (name === UNSEALED_FILE) return await this.#inner.create(name, data);
    await this.#inner.create(name, await this.#key.seal(name, data));
  }

  /**
   * Removes a file as the storage under it does.
   */
  remove(path: string): Promise<boolean> {
    return this.#inner.remove(path);
  }

  /**
   * Throws as the storage under it does when the vault has moved.
   */
  assertInPlace(): Promise<void> {
    return this.#inner.assertInPlace();
  }

  /**
   * Whether the storage under it can still be reached.
   */
  reach(): Promise<StorageReach> {
    return this.#inner.reach();
  }
}
