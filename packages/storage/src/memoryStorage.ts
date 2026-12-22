/**
 * @module
 * The in-memory storage adapter (#1422): a vault's files in a map, for tests that need storage
 * without a disk, and the reference every other adapter is held to by the conformance suite. It
 * keeps the interface's promises the way a backend must: a file is created whole or not at all,
 * never replaced, and never changed by a caller holding the bytes it gave or got back.
 */
import { ArgumentError } from "@notorious/validation/errors";
import {
  MAX_FILE_BYTES,
  type OpenStorage,
  type StorageEntry,
  type StorageReach,
} from "./storage.ts";
import {
  StorageExistsError,
  StorageFailedError,
  StorageMissingError,
  StorageTooLargeError,
  VaultFenceError,
} from "./storageErrors.ts";
import { parseFolderPath, parseVaultPath } from "./vaultPath.ts";

/**
 * How an in-memory storage is made.
 */
export interface MemoryStorageOptions {
  /**
   * The largest file it takes or gives, in bytes; `MAX_FILE_BYTES` when left out.
   */
  readonly maxFileBytes?: number;
  /**
   * The most bytes all its files hold together, like a disk's size: a create past it fails as a
   * full disk does. Unlimited when left out.
   */
  readonly capacity?: number;
}

/**
 * Sorts entries by name, by code unit, as every adapter lists them.
 */
function byName(left: StorageEntry, right: StorageEntry): number {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

/**
 * A vault's files held in memory. Folders are implied by the files under them, as in a bucket.
 */
export class MemoryStorage implements OpenStorage {
  readonly #files = new Map<string, Uint8Array>();
  readonly #maxFileBytes: number;
  #capacity: number;
  #used = 0;
  #reach: StorageReach = "ok";

  constructor(options: MemoryStorageOptions = {}) {
    this.#maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
    this.#capacity = options.capacity ?? Number.POSITIVE_INFINITY;
  }

  /**
   * Fills the storage up, as a disk does when something else takes its space: the next create
   * that needs a byte fails as a full disk, and what is already held stays readable.
   */
  fillUp(): void {
    this.#capacity = this.#used;
  }

  /**
   * Takes the capacity limit away again, as a disk does once space is freed.
   */
  makeRoom(): void {
    this.#capacity = Number.POSITIVE_INFINITY;
  }

  /**
   * Makes the storage unreachable, as a vault folder moved while open, or refused, is: every
   * operation after this stops with `vault_moved`, and `reach` answers `reach`.
   */
  takeAway(reach: Exclude<StorageReach, "ok"> = "moved"): void {
    this.#reach = reach;
  }

  /**
   * Throws `vault_moved` once the storage is taken away.
   */
  assertInPlace(): Promise<void> {
    if (this.#reach === "ok") return Promise.resolve();
    return Promise.reject(new VaultFenceError("vault_moved", "the vault's storage has gone"));
  }

  /**
   * Whether the storage is still there.
   */
  reach(): Promise<StorageReach> {
    return Promise.resolve(this.#reach);
  }

  /**
   * Lists the files and folders directly inside `folder`.
   */
  async list(folder: string): Promise<readonly StorageEntry[]> {
    const segments = parseFolderPath(folder);
    await this.assertInPlace();
    const prefix = segments.length === 0 ? "" : `${segments.join("/")}/`;
    const found = new Map<string, boolean>();
    for (const path of this.#files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf("/");
      found.set(slash === -1 ? rest : rest.slice(0, slash), slash !== -1);
    }
    return [...found].map(([name, isFolder]) => ({ name, isFolder })).sort(byName);
  }

  /**
   * Reads a copy of a file, so the caller can change it without changing the file.
   */
  async read(path: string): Promise<Uint8Array> {
    const key = parseVaultPath(path).join("/");
    await this.assertInPlace();
    const bytes = this.#files.get(key);
    if (bytes === undefined) {
      if (this.#holdsFolder(key)) throw new VaultFenceError("not_a_file", `${key} is a folder`);
      throw new StorageMissingError(key);
    }
    if (bytes.byteLength > this.#maxFileBytes) {
      throw new StorageTooLargeError(key, bytes.byteLength, this.#maxFileBytes);
    }
    return bytes.slice();
  }

  /**
   * Keeps a copy of `data` under `path`, checked and placed in one step, so of two creates of one
   * path exactly one is kept.
   */
  async create(path: string, data: Uint8Array): Promise<void> {
    const segments = parseVaultPath(path);
    // A caller outside TypeScript can hand over anything, and only bytes are a file's content.
    if (!(data instanceof Uint8Array)) {
      throw new ArgumentError({
        message: "a file's content is bytes",
        context: { argument: "data" },
      });
    }
    const key = segments.join("/");
    if (data.byteLength > this.#maxFileBytes) {
      throw new StorageTooLargeError(key, data.byteLength, this.#maxFileBytes);
    }
    await this.assertInPlace();
    // Nothing below waits, so the check and the placing happen as one step.
    for (let depth = 1; depth < segments.length; depth++) {
      const above = segments.slice(0, depth).join("/");
      if (this.#files.has(above)) {
        throw new VaultFenceError("not_a_folder", `${above} is a file, so ${key} cannot go in it`);
      }
    }
    if (this.#files.has(key) || this.#holdsFolder(key)) throw new StorageExistsError(key);
    if (this.#used + data.byteLength > this.#capacity) {
      throw new StorageFailedError("full", "There is not enough space on the disk.");
    }
    this.#files.set(key, data.slice());
    this.#used += data.byteLength;
  }

  /**
   * Removes a file, answering whether one was there.
   */
  async remove(path: string): Promise<boolean> {
    const key = parseVaultPath(path).join("/");
    await this.assertInPlace();
    const bytes = this.#files.get(key);
    if (bytes === undefined) {
      if (this.#holdsFolder(key)) throw new VaultFenceError("not_a_file", `${key} is a folder`);
      return false;
    }
    this.#files.delete(key);
    this.#used -= bytes.byteLength;
    return true;
  }

  /**
   * True when some file is inside `key`, so `key` is a folder.
   */
  #holdsFolder(key: string): boolean {
    const prefix = `${key}/`;
    for (const path of this.#files.keys()) if (path.startsWith(prefix)) return true;
    return false;
  }
}
