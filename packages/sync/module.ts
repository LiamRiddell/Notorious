/**
 * @module
 * @notorious/sync: the sync worker (#1423, ADR-0333), which keeps a vault folder on this machine in
 * step with a storage backend the person brings, an S3-compatible bucket or a WebDAV folder. Every
 * file is sealed with the vault's sync key before it leaves and opened after it comes back, and a
 * pass copies only the files the other side lacks. See README.md for its job and what it may
 * depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/sync";

/**
 * The module the shell host starts for a `sync` thread.
 */
export const SYNC_WORKER_URL: URL = new URL("./src/worker.ts", import.meta.url);

export {
  backendFence,
  fencedFetcher,
  openBackend,
  SYNC_BACKEND,
  type SyncBackend,
} from "./src/backends.ts";
export {
  newSyncKeyBytes,
  SYNC_KEY_BYTES,
  SyncKey,
  SyncKeyError,
  type SyncKeyProblem,
} from "./src/syncKey.ts";
export { SyncVaultError, type SyncVaultProblem } from "./src/syncErrors.ts";
export {
  SYNC_RAN,
  SYNC_RUN,
  SYNC_START,
  SYNC_STATUS_NOTICE,
  SYNC_STOP,
  type SyncOpeners,
  type SyncReply,
  type SyncStart,
  SyncWorkerState,
} from "./src/syncMessages.ts";
export {
  fullPass,
  pushPass,
  SYNC_PARALLEL,
  type SyncPassKind,
  type SyncReport,
  type SyncSides,
} from "./src/syncPass.ts";
export { RECORD_FORMAT, RECORDS_KEPT, SyncRecord } from "./src/syncRecord.ts";
export { NO_WARDEN, PortWarden, type SyncWarden, type WardenPort } from "./src/syncWarden.ts";
export {
  isOffline,
  MAX_LISTED_REFUSALS,
  MAX_REASON_LENGTH,
  MAX_REFUSAL_LENGTH,
  REFUSED_FILE,
  type RefusedFile,
  STARTING_STATUS,
  stopReason,
  SYNC_STATUS,
  type SyncState,
  type SyncStatus,
} from "./src/syncStatus.ts";
export {
  FolderIndex,
  inCopyOrder,
  isOlderChunk,
  isRemovable,
  isRemovalPlace,
  MANIFEST_PATH,
  MAX_SYNCED_FILES,
  walkFiles,
} from "./src/vaultFiles.ts";
export { SYNC_TIMING, type SyncTiming, VaultSync, type VaultSyncParts } from "./src/vaultSync.ts";
