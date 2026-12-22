/**
 * @module
 * The storage interface a vault's files are read and written through (#1422, ADR-0333). It is
 * shaped by the vault format rather than by any backend: files are written once, whole, and never
 * changed, and each folder of changes has one writer, so storage needs four operations and no
 * more. It has no rename and no overwrite, because the format never needs them. The local folder
 * on this machine is its first adapter (`@notorious/storage-local`); an S3-compatible bucket
 * (`@notorious/storage-s3`) and a WebDAV server (`@notorious/storage-webdav`) are the next, each in
 * an adapter package of its own, and an in-memory adapter stands in for them in tests
 * (`@notorious/storage/memory`).
 *
 * ```mermaid
 * flowchart LR
 *   Vault["Vault worker"] --> Storage["VaultStorage<br/>list, read, create, remove"]
 *   Storage --> Local["Local folder adapter"]
 *   Storage --> Memory["In-memory adapter (tests)"]
 *   Storage --> Remote["S3-compatible, WebDAV<br/>(through storage/remote)"]
 * ```
 */

/**
 * One entry of a listed folder: a file or a folder, by its name inside the folder listed.
 */
export interface StorageEntry {
  /**
   * The entry's name: one vault path segment, never a path.
   */
  readonly name: string;
  /**
   * True for a folder, false for a file.
   */
  readonly isFolder: boolean;
}

/**
 * The largest file any adapter stores or reads unless it is opened with a smaller limit: the
 * largest file the vault format has (a blob, at most 1 GiB), so no vault file is ever refused,
 * and a file past it (one dropped into a vault by hand or by a hostile sync) is refused by name
 * before it is read into memory.
 */
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;

/**
 * Where a vault's files are kept, read and written through four operations shaped by the vault
 * format. Every path is a vault path (`parseVaultPath`): forward slashes, names from a strict
 * allowlist, relative to the vault's root. A path that is not one is refused with a
 * `VaultPathError` before the backend is touched.
 *
 * Every failure is one of the storage errors (`STORAGE_ERRORS`): `StorageMissingError` for a file
 * that is not there, `StorageExistsError` for a create of one that is, `StorageTooLargeError` for a
 * file past the adapter's limit, `StorageFailedError` for the backend refusing or failing (a full
 * disk, access taken away, a server gone), and `VaultFenceError` for a path the fence will not let
 * through. Any other error is a fault in the adapter.
 */
export interface VaultStorage {
  /**
   * Lists a folder's entries, sorted by name. `""` lists the vault's root. An entry whose name is
   * no vault name is left out, as is a file still being written, so a list never shows a file that
   * is not whole. A folder that is not there, or a path that names a file, lists as empty: a
   * bucket cannot tell a folder with nothing in it from no folder at all.
   */
  list(folder: string): Promise<readonly StorageEntry[]>;
  /**
   * Reads a file whole. Throws `StorageMissingError` when it is not there and `VaultFenceError`
   * (`not_a_file`) when the path names a folder.
   */
  read(path: string): Promise<Uint8Array>;
  /**
   * Creates a file that must not exist yet, whole or not at all: a failure partway (a full disk,
   * a crash, a dropped connection) leaves no file under the name. Any folders above it are made
   * as needed. Throws `StorageExistsError` when a file or folder is already there, and of two
   * creates of one path at once exactly one succeeds. Never replaces anything.
   */
  create(path: string, data: Uint8Array): Promise<void>;
  /**
   * Removes a file and answers whether one was there. Only what the vault's rules let this device
   * remove reaches here: compaction's own change files, snapshots and archive pieces once others
   * cover them (ADR-0062), and a damaged copy once its bytes are kept under another name. A
   * folder is refused with `VaultFenceError` (`not_a_file`).
   */
  remove(path: string): Promise<boolean>;
}

/**
 * Whether the storage a vault was opened on can still be reached: in place, moved or gone (its
 * drive unplugged, its server gone), or there but refused.
 */
export type StorageReach = "ok" | "moved" | "denied";

/**
 * Where an open vault's storage is, looked at without reading or writing a vault file: the vault
 * worker's health check (the banner that says a vault moved) and its check before a change that
 * could not be saved.
 */
export interface StoragePlace {
  /**
   * Throws `VaultFenceError` (`vault_moved`) when the storage is no longer the one opened.
   */
  assertInPlace(): Promise<void>;
  /**
   * Whether the storage is still the one opened and can be read, without throwing.
   */
  reach(): Promise<StorageReach>;
}

/**
 * A vault's storage as the vault worker opens it: the four operations and where it is.
 */
export interface OpenStorage extends VaultStorage, StoragePlace {}
