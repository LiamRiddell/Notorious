/**
 * @module
 * @notorious/storage-local: the local folder adapter of the storage interface (#1422, ADR-0333),
 * which keeps the per-vault fence. The vault worker opens a vault folder with it and then reads and
 * writes only through `VaultStorage`. See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/storage-local";

export {
  isWithin,
  type LocalFolderOptions,
  LocalFolderStorage,
  TEMPORARY_SUFFIX,
  type WriteBytes,
} from "./src/localFolderStorage.ts";
export { isDiskError, storageFailure } from "./src/diskErrors.ts";
export type { CreatedShape } from "@notorious/storage";
