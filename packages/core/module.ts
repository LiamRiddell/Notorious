/**
 * @module
 * @notorious/core: the headless core (docs/architecture/core.md). See README.md for its job
 * and what it may depend on. The shell host in `apps/desktop` starts it in the core worker
 * (`apps/desktop/coreWorker.ts`, which composes it with the plugin packages, ADR-0364) and speaks
 * to it in the messages of coreMessages.ts; tests and tools may
 * also run its parts on their own thread, with no window.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/core";

export {
  AGENT_LINGER_MS,
  APP_VERSION,
  type AppEvent,
  type AppSnapshot,
  type CloseCheck,
  FIRST_VAULT_NAME,
  MAX_NAMED_AGENTS,
  SESSION_SETTING,
  WHATS_NEW_SETTING,
  type WriteResult,
} from "./src/appCoreTypes.ts";
export { AppCore } from "./src/appCore.ts";
export { type AppCoreOptions } from "./src/appCoreOptions.ts";
export { canonicalFolder, defaultVaultLocation, vaultLocation } from "./src/vaultLocations.ts";
export {
  FOLDER_PROBLEMS,
  type FolderProblem,
  FolderRefusal,
  type RecentVault,
  statusKey,
  statusOf,
  type VaultStatus,
} from "./src/vaultStatus.ts";
export { HEALTH_POLL_MS, HEALTHY, WORKING_MS } from "./src/attachedVault.ts";
export {
  type CrashReport,
  type LastSession,
  lastSessionCrash,
  readCrash,
} from "./src/lastSession.ts";
export {
  BRIDGE_METHODS,
  EVENT_WAIT_MS,
  MAX_QUEUED_EVENTS,
  MAX_SUBSCRIPTIONS,
  PageBridge,
  type PageBridgeOptions,
  RESUMABLE_EVENTS,
} from "./src/pageBridge.ts";
export { routeOf } from "./src/pageEventRoutes.ts";
export { VaultRestarted } from "./src/vaultRefusals.ts";
export {
  answeredEntry,
  countsAt,
  CRASH_FOLDER,
  type CrashFiles,
  CrashLog,
  type CrashLogOptions,
  entryTechnical,
  fittedEntry,
  folderCrashFiles,
  MAX_CRASHES_PER_MINUTE,
  readEntry,
  SEEN_FILE,
  stoppedPart,
} from "./src/crashLog.ts";
export {
  REAL_SUPERVISOR_CLOCK,
  type Supervised,
  SUPERVISION,
  Supervisor,
  type SupervisorClock,
} from "./src/supervisor.ts";
export {
  type AgentEndpointOptions,
  agentRunners,
  agentThreads,
  createAgentGateway,
  FULL_ACCESS,
  inProcessConnect,
  startAgentEndpoint,
  tokenAccess,
} from "./src/agents.ts";
export {
  type AgentGrant,
  APPROVAL_TIMEOUT_MS,
  type ApprovalAnswer,
  type ApprovalRequest,
} from "./src/agentApprovals.ts";
export {
  type CoreFence,
  type CoreStart,
  type HostMessage,
  MAX_REPLY_MESSAGE,
  readHostMessage,
  readWorkerMessage,
  type Reply,
  replyFailed,
  replyWith,
  reportFence,
  type WorkerMessage,
} from "./src/coreMessages.ts";
export {
  NO_WINDOWS,
  NO_WINDOWS_STATE,
  WINDOW_ASK_TIMEOUT_MS,
  WINDOW_OUTCOME,
  WINDOW_REFUSAL_TEXT,
  WINDOW_REFUSALS,
  type WindowOutcome,
  type WindowPort,
  type WindowRefusal,
  type WindowsState,
} from "./src/windowPort.ts";
export {
  NO_RENDERS,
  RENDER_OPEN_OUTCOME,
  RENDER_OPEN_TIMEOUT_MS,
  RENDER_REFUSAL_TEXT,
  RENDER_REFUSALS,
  type RenderOpenOutcome,
  type RenderPort,
  type RenderRefusal,
} from "./src/renderPort.ts";
export {
  RENDER_LIMITS,
  type RenderAcquired,
  RenderHost,
  type RenderHostOptions,
  type RenderLease,
  type RenderLimits,
  RenderRefused,
  type RenderSessions,
} from "./src/renderHost.ts";
export {
  isRenderName,
  isWindowName,
  MAIN_WINDOW,
  MAX_RENDER_SESSIONS,
  MAX_SESSIONS,
  SESSION_REFUSAL_TEXT,
  SESSION_REFUSALS,
  SessionRefusal,
  type SessionRefusalReason,
  WINDOW_GONE,
  WindowSession,
} from "./src/windowSession.ts";
export {
  CLOSE_WAIT_MS,
  type CoreParts,
  CoreService,
  type CoreStarter,
  HOST_EVENTS,
} from "./src/coreService.ts";
export { startCoreParts } from "./src/coreParts.ts";
export { boardForExport } from "./src/exportThread.ts";
export {
  type CoreComposition,
  type CorePluginOptions,
  NO_COMPOSITION,
} from "./src/corePluginOptions.ts";
export {
  CONTENT_THREAD,
  type ContentAnswer,
  type ContentOpenRequest,
  ContentPool,
  contentPoolSize,
  ContentUnavailable,
  type LostDocument,
  MAX_CONTENT_WORKERS,
  startContentWorker,
} from "./src/contentPool.ts";
export {
  beginContentEditing,
  type ContentEditing,
  type EditingAnswer,
  type EditingLease,
  endContentEditing,
  type PointedDocument,
} from "./src/contentEditing.ts";
export {
  HISTORY_THREAD,
  REPLAY_IDLE_MS,
  type ReplayAuthorUndoPlan,
  type ReplayComparisonView,
  type ReplayDiscardPlan,
  type ReplayFrameView,
  type ReplayNotice,
  ReplayRefusal,
  type ReplayRestorePlan,
  ReplayService,
  type ReplayServiceOptions,
  type ReplaySessionView,
  type ReplayTimelineView,
} from "./src/replayService.ts";
export {
  DIALOG_TIMEOUT_MS,
  type FolderChoice,
  type FolderDialogPort,
  NO_FOLDER_DIALOG,
  type SaveChoice,
  SHOW_TIMEOUT_MS,
  SPACE_TIMEOUT_MS,
} from "./src/folderDialogPort.ts";
export {
  type ExchangeRatesSource,
  NO_EXCHANGE_RATES_SOURCE,
  RATES_TIMEOUT_MS,
} from "./src/exchangeRatesPort.ts";
export {
  EMBED_PREVIEW_ASK_TIMEOUT_MS,
  EMBED_PREVIEW_WORKER_URL,
  type EmbedPreviewSource,
  LINK_PREVIEW_WORKER_URL,
  NO_EMBED_PREVIEW_SOURCE,
} from "./src/embedPreviewPort.ts";
export {
  EMBED_PREVIEW_FETCH,
  type EmbedPreviewReply,
  handleEmbedPreviewMessage,
} from "./src/embedPreviewHandler.ts";
export {
  NO_RELEASE_SOURCE,
  RELEASE_ASK_TIMEOUT_MS,
  RELEASE_FETCH_TIMEOUT_MS,
  type ReleaseSource,
  UPDATE_WORKER_URL,
} from "./src/releasePort.ts";
export { handleReleaseMessage, RELEASE_FETCH, type ReleaseReply } from "./src/updateHandler.ts";
export { EmbedPreviews, FolderEmbedStore, MemoryEmbedStore } from "./src/embedPreviews.ts";
export {
  AGENT_ENDINGS,
  AGENT_REFUSALS,
  type AgentQuestion,
  type AgentRunParts,
  type AgentRunSession,
  blockContext,
  type ChatHistoryMessage,
  type ContextBlock,
  conversationFor,
  FAILURE_SENTENCES,
  failureSentence,
  MAX_AGENT_STEPS,
  MAX_BLOCK_CONTEXT,
  MAX_CONTEXT_TEXT,
  MAX_HISTORY_MESSAGES,
  MAX_HISTORY_TEXT,
  readHistory,
  runAgent,
  SYSTEM_PROMPT,
} from "./src/agentRun.ts";
export {
  cleanChunk,
  NO_TURN_SOURCE,
  readTurnReport,
  TURN_CALL,
  TURN_ENDS,
  TURN_REPORT,
  type TurnCall,
  type TurnHandle,
  type TurnReport,
  type TurnSource,
} from "./src/turnSourcePort.ts";
export { HostTurns, MAX_TURN_REPORTS, STOP_GRACE_MS } from "./src/hostTurns.ts";
export { FAILURE_CODES, turnsFromComplete } from "./src/turnsOverCompletions.ts";
export { builtInName, BuiltInSession } from "./src/builtInAgent.ts";
export {
  CALL_TOOL,
  DESCRIBE_TOOL,
  type OfferedTool,
  RUN_TOOLS,
  type ToolAnswer,
} from "./src/agentToolCalls.ts";
export {
  CALL_TIMEOUT_MS,
  callAddress,
  chatCompletionsProvider,
  type Fetcher,
  type ModelCall,
  type ModelFailure,
  type ModelMessage,
  type ModelOutcome,
  type ModelProvider,
  type ModelTool,
  type ModelToolCall,
  withinLimits,
} from "./src/modelProvider.ts";
export {
  MODEL_TIMEOUT_MS,
  MODEL_WORKER_URL,
  type ModelSource,
  NO_MODEL_SOURCE,
  readOutcome,
} from "./src/modelSourcePort.ts";
export {
  NO_SECRETS,
  SECRET_TIMEOUT_MS,
  type SecretPort,
  SECRETS_FAILED,
} from "./src/secretPort.ts";
export { CredentialKeyStore } from "./src/credentialKeyStore.ts";
export {
  NO_STORAGE_PROBER,
  PROBE_TIMEOUT_MS,
  PROBE_UNREACHABLE,
  readProbeOutcome,
  type StorageProber,
} from "./src/storageProbePort.ts";
export {
  newSyncKey,
  STORAGE_SECRETS_FAILED,
  STORAGE_UNAVAILABLE,
  type StorageCredentials,
  StorageSecrets,
  SYNC_KEY_BYTES,
} from "./src/storageSecrets.ts";
export {
  type HeardStatus,
  NO_SYNC,
  StorageSyncs,
  type StorageSyncsOptions,
  type SyncPort,
  type SyncStartRequest,
} from "./src/storageSync.ts";
export {
  CREDENTIALS_MISSING,
  type KeptBackend,
  MAX_KEPT_BACKENDS,
  readKeptBackends,
  STORAGE_SETTING,
  StorageBackends,
  type StorageBackendsOptions,
} from "./src/storageBackends.ts";
export { type KeyMove, keyStoreFor, moveKeys, MovingKeyStore } from "./src/keyMove.ts";
export { FileKeyStore, KEY_FILE, MAX_KEY_FILE_BYTES } from "./src/fileKeyStore.ts";
export { keepable, KEY_STORE_FAILED, type KeyStore, MemoryKeyStore } from "./src/keyStore.ts";
export { handleModelMessage, MODEL_CALL_FIELDS, MODEL_COMPLETE } from "./src/modelCall.ts";
export {
  DISCOVER_CALL_FIELDS,
  DISCOVER_TIMEOUT_MS,
  type DiscoverCall,
  discoverCall,
  MODEL_DISCOVER,
  readDiscovery,
  UNREACHABLE_DISCOVERY,
} from "./src/modelDiscover.ts";
export {
  ExchangeRatesKeeper,
  type ExchangeRatesOptions,
  LOOK_EVERY_MS,
  RATES_FILE,
  readRatesFile,
  REFRESH_AFTER_MS,
} from "./src/exchangeRates.ts";
export {
  allowSourceTreeReads,
  checkPong,
  type CorePaths,
  type CoreThreads,
  EXPORT_THREAD,
  FenceError,
  type RunningThread,
  SOLVE_ENVIRONMENT,
  startThread,
  startThreads,
  THREAD_SPECIFICATIONS,
  THREAD_START_TIMEOUT_MS,
  type ThreadAccess,
  threadPermissions,
  type ThreadSpecification,
  workerOptions,
} from "./src/threads.ts";
export {
  COMPOSED_ROLES,
  type ComposedRole,
  composeWorkerEntries,
  type WorkerEntries,
  workerEntryOf,
} from "./src/workerEntries.ts";
export { keptStatus, readKeptStatus } from "./src/keptVaultStatus.ts";
