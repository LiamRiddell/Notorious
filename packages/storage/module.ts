/**
 * @module
 * @notorious/storage: the storage interface a vault's files are read and written through (#1422,
 * ADR-0333), its errors, and the vault path rules every adapter checks a path with. Each backend
 * is an adapter package of its own (`@notorious/storage-local` first); the in-memory adapter is
 * this package's second entry point, `@notorious/storage/memory`, the conformance suite every
 * adapter passes is its third, `@notorious/storage/conformance`, and the fence every remote adapter
 * shares is its fourth, `@notorious/storage/remote`. See README.md for its job and
 * what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/storage";

export {
  MAX_FILE_BYTES,
  type OpenStorage,
  type StorageEntry,
  type StoragePlace,
  type StorageReach,
  type VaultStorage,
} from "./src/storage.ts";
export {
  isStorageError,
  STORAGE_ERRORS,
  StorageExistsError,
  StorageFailedError,
  type StorageFailure,
  StorageMissingError,
  StorageTooLargeError,
  VaultFenceError,
  type VaultFenceProblem,
} from "./src/storageErrors.ts";
export {
  isVaultPath,
  MAX_PATH_DEPTH,
  MAX_PATH_LENGTH,
  parseFolderPath,
  parseVaultPath,
  VaultPathError,
  type VaultPathProblem,
} from "./src/vaultPath.ts";
export { createText, hasFile, readText } from "./src/storedText.ts";
export type { CreatedShape } from "./src/createdShape.ts";
export {
  isSealedBytes,
  type KeyPurpose,
  newKeyBytes,
  SEALED_FORMAT,
  SEALED_HEADER_BYTES,
  SEALED_OVERHEAD_BYTES,
  SealedFileError,
  type SealedFileProblem,
  SEALING_KEY_BYTES,
  SealingKey,
  SealKeyError,
  type SealKeyProblem,
} from "./src/sealedFile.ts";
export {
  sealedLimit,
  type SealingOptions,
  SealingStorage,
  UNSEALED_FILE,
} from "./src/sealingStorage.ts";
