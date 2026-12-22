/**
 * @module
 * The storage of a vault this build may read but never write (ADR-0408 §2): one whose format is
 * newer than the build. Every document opened over it is shut to writes from the start, so no
 * save, seen mark, compaction or signature is attempted, and this storage refuses any write that
 * still reaches it, so nothing in the folder changes whatever asks.
 */
import { type OpenStorage, StorageFailedError, type StorageReach } from "@notorious/storage";
import type { StorageEntry } from "@notorious/storage";

/**
 * Why a write to a read-only vault is refused, for the log.
 */
const REFUSAL = "this vault was made by a newer Notorious; this version only reads it";

/**
 * A vault's storage that reads through to the storage under it and refuses every write.
 */
export class ReadOnlyStorage implements OpenStorage {
  readonly #inner: OpenStorage;

  constructor(inner: OpenStorage) {
    this.#inner = inner;
  }

  list(folder: string): Promise<readonly StorageEntry[]> {
    return this.#inner.list(folder);
  }

  read(path: string): Promise<Uint8Array> {
    return this.#inner.read(path);
  }

  create(path: string): Promise<void> {
    return Promise.reject(new StorageFailedError("denied", `${path}: ${REFUSAL}`));
  }

  remove(path: string): Promise<boolean> {
    return Promise.reject(new StorageFailedError("denied", `${path}: ${REFUSAL}`));
  }

  assertInPlace(): Promise<void> {
    return this.#inner.assertInPlace();
  }

  reach(): Promise<StorageReach> {
    return this.#inner.reach();
  }
}

/**
 * True when `storage` is a vault this build only reads.
 */
export function isReadOnlyStorage(storage: unknown): boolean {
  return storage instanceof ReadOnlyStorage;
}
