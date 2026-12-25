/**
 * @module
 * @notorious/vault: vault folders read and written through the storage interface, the vault
 * manifest, and the app state store. See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/vault";

/**
 * The module the core starts for a `vault-io` thread.
 */
export const VAULT_IO_WORKER_URL: URL = new URL("./src/worker.ts", import.meta.url);

/**
 * The export worker's module: one is started per export, fenced to the folder it writes into.
 */
export const EXPORT_WORKER_URL: URL = new URL("./src/exportWorker.ts", import.meta.url);

/**
 * The compaction worker's module: the vault worker starts one for each compaction run, so the app
 * must carry it (`tools/desktopApp.ts`).
 */
export {
  COMPACTION_WORKER_URL,
  type Rebuild,
  rebuildInWorker,
} from "./src/compactionSupervisor.ts";
export { COMPACTION_ASK, COMPACTION_REPLY } from "./src/compactionMessages.ts";
export { rebuildOverPort } from "./src/compactionRemote.ts";
export { ID_PATTERN, newId } from "./src/ids.ts";
// The vault reads and writes its files through the storage interface (#1422, ADR-0333); its
// path rules, its errors and the local folder adapter are passed on here for the core and the
// tests, which open a vault folder the way the vault worker does.
export {
  isVaultPath,
  MAX_PATH_DEPTH,
  MAX_PATH_LENGTH,
  type OpenStorage,
  parseVaultPath,
  StorageExistsError,
  StorageFailedError,
  StorageMissingError,
  type StorageReach as VaultReach,
  StorageTooLargeError,
  VaultFenceError,
  type VaultFenceProblem,
  VaultPathError,
  type VaultPathProblem,
  type VaultStorage,
} from "@notorious/storage";
export { isWithin, LocalFolderStorage, TEMPORARY_SUFFIX } from "@notorious/storage-local";
export { FILE_SYSTEM_ERRORS, isFileSystemError } from "./src/fileFailures.ts";
export { ConvertibleStorage, STAGED_MANIFEST, STAGING_FOLDER } from "./src/convertibleStorage.ts";
export {
  Conversion,
  type ConversionNames,
  conversionNames,
  type ConversionProgress,
  VaultEncryptionError,
  type VaultEncryptionProblem,
} from "./src/encryptExisting.ts";
export {
  ENCRYPTION_SCHEME,
  encryptionOf,
  isKeyOf,
  type VaultEncryption,
} from "./src/encryption.ts";
export {
  createVault,
  MANIFEST_FILE,
  manifestPath,
  type ManifestReading,
  manifestText,
  type OpenVault,
  openVault,
  parseManifest,
  readManifestText,
  signedManifest,
  VAULT_FOLDERS,
  VAULT_FORMAT_VERSION,
  VaultError,
  type VaultManifest,
  type VaultProblem,
} from "./src/vault.ts";
export { type MacPurpose, VaultMac } from "./src/vaultMacs.ts";
export { isReadOnlyStorage, ReadOnlyStorage } from "./src/readOnlyStorage.ts";
export {
  appDataFolder,
  type AppState,
  AppStateError,
  checkSettingKey,
  checkVaultRecord,
  KvAppState,
  MemoryAppState,
  type Platform,
  readVaultRecord,
  type VaultRecord,
} from "./src/appState.ts";
export { CachedAppState, SETTING_TEXT_KEPT, SETTINGS_KEPT } from "./src/cachedAppState.ts";
export {
  decodeSeen,
  encodeSeen,
  latestSeen,
  otherDevices,
  readSeenName,
  SEEN_FORMAT,
  SEEN_KEPT,
  seenFolder,
  type SeenMark,
  seenName,
  writeSeen,
} from "./src/seen.ts";
export {
  type AppendBytes,
  BoardJournal,
  checksum,
  decodeRecords,
  encodeRecord,
  JOURNAL_FULL,
  JOURNAL_SUFFIX,
  MAX_JOURNAL_BYTES,
  RECORD_HEADER,
  replaceJournal,
  wholeLength,
  WRITING_SUFFIX,
} from "./src/journal.ts";
export {
  JournalGaps,
  type JournalRead,
  NOTHING_READ,
  recordsLackedBy,
  takeInReadable,
  takeInRecords,
  tryRead,
} from "./src/journalGaps.ts";
export {
  encodeThreadJournal,
  THREAD_INDEX_JOURNAL,
  THREAD_JOURNAL_FOLDER,
  ThreadJournal,
} from "./src/threadJournal.ts";
export {
  CHUNK_FORMAT,
  CHUNK_HEADER_BYTES,
  chunkName,
  type Coverage,
  decodeChunk,
  decodeSnapshot,
  encodeChunk,
  type EncodedSnapshot,
  encodeSnapshot,
  type FileProblem,
  type InventoryEntry,
  MAX_CHUNK_NUMBER,
  MAX_CHUNK_PAYLOAD,
  MAX_INVENTORY,
  MAX_SNAPSHOT_BYTES,
  readChunkFile,
  readChunkName,
  readSnapshotSignatureName,
  sha256Hex,
  SNAPSHOT_FORMAT,
  snapshotSignatureName,
  VaultFileError,
} from "./src/files.ts";
export {
  type DeviceKey,
  DeviceKeyError,
  deviceKeyFrom,
  newDeviceSeed,
  publicKeyText,
  readPublicKey,
} from "./src/deviceKeys.ts";
export {
  type Decision,
  DEVICE_ROLES,
  type DeviceRecord,
  type DeviceRole,
  encodeLedgerRecord,
  RecordError,
  recordName,
  type RecordProblem,
} from "./src/ledgerRecords.ts";
export {
  Ledger,
  type LedgerDevice,
  type LedgerProblem,
  type LedgerRoot,
  readLedger,
  type WaitingDevice,
} from "./src/ledger.ts";
export { type DeviceIdentity, trustOf, VaultTrust } from "./src/trust.ts";
export {
  serveWarden,
  supersededHere,
  WARDEN_ATTACH,
  type WardenParts,
  type WardenServePort,
} from "./src/syncWarden.ts";
export { type DeviceRow, vaultFloors } from "./src/vaultDevices.ts";
export {
  boardFolder,
  compareSnapshots,
  DocumentStore,
  listChunkNumbers,
  type SchemaWatch,
  type SkippedFile,
  THREADS_FOLDER,
  TREE_FOLDER,
} from "./src/document.ts";
export {
  DOCUMENT_FORMAT,
  DOCUMENT_KINDS,
  DocumentError,
  type DocumentKind,
  type DocumentManifest,
  type DocumentProblem,
} from "./src/documentManifest.ts";
export { listSnapshots, type SnapshotOnDisk } from "./src/documentFiles.ts";
export { FileHeldStore, HELD_FILE, HELD_FOLDER, heldChunksIn } from "./src/heldFile.ts";
export { firstTouching, heldAmong, outdatedPlugins } from "./src/heldPolicy.ts";
export {
  HeldChunks,
  heldPathProblem,
  heldRecordUnreadable,
  type HeldStore,
  MAX_HELD_CHUNKS,
} from "./src/heldChunks.ts";
export {
  type GatedChunks,
  holdForDependencies,
  MAX_PRESENT_VERSIONS,
  type WaitingChunk,
} from "./src/dependencyGate.ts";
export {
  type GatedSnapshots,
  holdSnapshotsForDependencies,
  MAX_NEEDED_VERSIONS,
  MAX_SNAPSHOT_DOCUMENTS,
  neededBy,
} from "./src/snapshotGate.ts";
export {
  attachVerdicts,
  MAX_VERDICTS,
  MAX_WAITING_SNAPSHOTS,
  readVerdictNames,
  type SnapshotNeeds,
  SnapshotVerdicts,
  VERDICT_NAME_PATTERN,
  verdictRecordUnreadable,
  verdictsOf,
  type VerdictStore,
} from "./src/snapshotVerdicts.ts";
export {
  attachVerdictsIn,
  FileVerdictStore,
  VERDICT_FILE,
  VERDICT_FOLDER,
  verdictsIn,
} from "./src/snapshotVerdictFile.ts";
export {
  ARCHIVE_FORMAT,
  archiveChain,
  archivedChanges,
  archiveFilesTo,
  archiveFormatOf,
  type ArchivePiece,
  buildArchivePiece,
  canonicalJson,
  changesOfCheckpoint,
  type Checkpoint,
  CHECKPOINT_MS,
  checkpointsOf,
  decodeArchivePiece,
  encodeArchivePiece,
  type HistoryVersion,
  hourOf,
  listArchivePieces,
  MAX_ARCHIVE_BYTES,
  type PieceOnDisk,
  sameVersion,
  versionAfter,
  writeArchivePiece,
} from "./src/archive.ts";
export {
  chunksPast,
  COMPACT_AFTER_CHUNKS,
  compactDocument,
  type CompactionResult,
  coversAll,
} from "./src/compaction.ts";
export {
  chooseFold,
  coveredPieces,
  dayOf,
  FOLD_AFTER_MS,
  FOLD_DAY_MS,
  foldArchive,
  foldCheckpoints,
  foldPieces,
  type FoldResult,
  piecesToFold,
  versionWithin,
} from "./src/folding.ts";
export {
  AWAY_GRACE_DAYS,
  AWAY_GRACE_MS,
  chooseCut,
  type Hold,
  type HoldOrVersion,
  latestChangeTime,
  retentionMs,
  THIN_AT_MOST_EVERY_MS,
  thinHistory,
  type ThinnedHistory,
  thinningFor,
  writerHolds,
  writerLimits,
} from "./src/thinning.ts";
export {
  openThreads,
  THREAD_SAVE_DELAY_MS,
  THREAD_SAVE_RETRY_MS,
  VaultThreads,
} from "./src/threads.ts";
export {
  MAX_OPEN_THREADS,
  MESSAGE_SAVE_DELAY_MS,
  MESSAGE_SAVE_RETRY_MS,
  openThreadMessages,
  threadFolder,
  VaultThreadMessages,
} from "./src/threadMessages.ts";
export {
  BLOB_EXTENSIONS,
  BlobError,
  type BlobExtension,
  type BlobProblem,
  DAMAGED_MARK,
  getBlob,
  MAX_BLOB_FILE,
  putBlob,
} from "./src/blobs.ts";
export {
  createBoard,
  openBoard,
  openTree,
  type RestoreEntry,
  type TreeChange,
} from "./src/boards.ts";
export { isAccessDenied, type VaultHealth } from "./src/vaultHealth.ts";
export {
  MAX_UNSAVED_BYTES,
  SAVE_DELAY_MS,
  SAVE_RETRY_MS,
  type UnsavedChanges,
  WATCH_BEFORE_SAVE_MS,
} from "./src/vaultServiceTypes.ts";
export { VaultService } from "./src/vaultService.ts";
export { VaultCloseError } from "./src/vaultCloseError.ts";
export { BoardFence, FENCE_WAIT_MS } from "./src/boardFence.ts";
export {
  handleVaultMessage,
  type Post,
  VAULT_MESSAGES,
  type VaultReply,
} from "./src/vaultMessages.ts";
export { VaultWorkerState } from "./src/vaultWorkerState.ts";
export {
  checkSpace,
  CLUSTER_BYTES,
  DENO_DISK,
  type ExportDisk,
  type ExportFileInput,
  exportSize,
  ExportSpaceError,
  type ExportWriteOptions,
  isExportPath,
  isPlainFileName,
  MAX_EXPORT_DEPTH,
  MAX_EXPORT_FILES,
  MAX_EXPORT_TEXT,
  numberedName,
  readableBytes,
  readExportFiles,
  twoSizes,
  utf8Length,
  writeExport,
  ZONE_MARK,
} from "./src/exportWriter.ts";
export { boardStamp, MAX_STAMP_FILES, othersStamp } from "./src/boardStamp.ts";
export { LOOK_BEFORE_WRITE_MS, SchemaLook } from "./src/schemaLook.ts";
export {
  type AssetRequest,
  ASSETS_FOLDER,
  cappedRegistryStorage,
  FileRefused,
  MAX_REGISTRY_CHUNK,
  type ReadFile,
  type StoreRequest,
  VaultAssets,
  WALK_SLICE,
} from "./src/vaultAssets.ts";
export { ASSET_MESSAGE_TYPES, handleAssetMessage } from "./src/assetMessages.ts";
export {
  fullDriveRefusal,
  getImageFile,
  getRowFile,
  ImageRefused,
  isDiskFull,
  putImageFile,
  putRowFile,
  RowFileRefused,
} from "./src/vaultFiles.ts";
export { ChunkAppender } from "./src/chunkAppender.ts";
export { readSnapshotDocument } from "./src/snapshotDocument.ts";
export { snapshotHolds } from "./src/snapshotHolds.ts";
export {
  chunkSetName,
  ContentFiles,
  type ContentLoad,
  documentFolders,
  type LoadedContentState,
  MAX_CARRIED_ENTRIES,
  MAX_CARRIED_TEXT,
} from "./src/contentFiles.ts";
export {
  connectContent,
  type ContentMaker,
  type ContentRequest,
  copyContent,
  createContent,
  FIRST_SNAPSHOT_BYTES,
  loadContent,
  MAX_CONTENT_VERSIONS,
  MAX_SAVE_CHUNKS,
} from "./src/contentPort.ts";
export {
  type BlobNamer,
  getNamedBlob,
  keyedBlobNamer,
  NAMED_BLOB,
  PLAIN_BLOB_NAMER,
  putNamedBlob,
  SwitchingBlobNamer,
} from "./src/blobs.ts";
