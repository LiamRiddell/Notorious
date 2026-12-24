/**
 * @module
 * @notorious/mcp-gateway: the local MCP endpoint, its tools generated from the command
 * registry. See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/mcp-gateway";

export { GATEWAY_VERSION } from "./src/gatewayVersion.ts";
export {
  type Activity,
  ACTIVITY_LENGTH,
  BoardConnection,
  ConnectionError,
  REPLY_TIMEOUT_MS,
} from "./src/boardConnection.ts";
export {
  ConnectionsFollow,
  type ConnectionsRunner,
  type ConnectionsSnapshot,
  type NumberedEvent,
} from "./src/connectionsResource.ts";
export { BUILT_IN_MARK, claimsBuiltIn, outsideName, writerName } from "./src/agentNames.ts";
export {
  type Access,
  type GatewayOptions,
  MAX_AGENT_SESSIONS,
  MAX_SUBSCRIPTIONS,
  MCP_VERSIONS,
  McpGateway,
  type Notify,
  reportedClientName,
  type SessionAgent,
  unknownTool,
} from "./src/gateway.ts";
export {
  type AccessCheck,
  type AccessRefused,
  type AgentClient,
  BODY_DEADLINE_MS,
  CLOSE_DEADLINE_MS,
  DEFAULT_MCP_PORT,
  type HttpOptions,
  MAX_BODY_BYTES,
  MAX_BODY_DEPTH,
  MCP_PATH,
  type McpEndpoint,
  nestsDeeperThan,
  refuseOutsider,
  serveMcp,
  SWEEP_EVERY_MS,
} from "./src/http.ts";
export { SESSION_END_MS, SESSION_IDLE_MS } from "./src/sessionIdle.ts";
export { ERRORS, type Incoming, readIncoming, type RequestId } from "./src/jsonRpc.ts";
export {
  boardActivity,
  BOARDS_URI,
  boardUri,
  linkTouched,
  NO_WRITER_NAME,
  readAddress,
  RESOURCE_TEMPLATES,
} from "./src/resources.ts";
export {
  AgentSession,
  type Budget,
  type Connect,
  DEFAULT_BUDGET,
  MAX_EARLIER_THREADS,
  MAX_RUN_BYTES,
  RECONNECT_FIRST_MS,
  RECONNECT_LAST_MS,
  RECONNECT_TRIES,
  type Scope,
  scopeRuns,
  scopeVault,
  type SessionEvents,
} from "./src/session.ts";
export {
  KEPT_NOTIFICATIONS,
  type LoggedNotification,
  NotificationLog,
  readLastEventId,
} from "./src/notificationLog.ts";
export { runShim, type ShimOptions } from "./src/stdio.ts";
export { ACCESS_TOOL, accessTool, reachesEverything } from "./src/accessTool.ts";
export {
  bindingAnswerOf,
  BOARD_LIST_BINDING,
  type ExplainAnswer,
  GatewayRunTransaction,
} from "./src/runTransaction.ts";
export {
  API_URI,
  apiResources,
  APP_CODE_MODE,
  callCodeModeTool,
  CODE_MODE_TOOLS,
  CodeModeRunner,
  codeModeTools,
  MAX_RUN_KEY,
  MAX_RUN_NOTE,
  readApiResource,
  runAnswer,
  type SessionApi,
  sessionApi,
} from "./src/codeModeTools.ts";
export { CODE_MODE_VAULT_WRITES, CODE_MODE_WHOLE_READS } from "./src/codeModeDirectTools.ts";
export { CANCEL_NOTIFICATION } from "./src/runCancel.ts";
export {
  MAX_PROGRESS_LINE,
  MAX_PROGRESS_NOTIFICATIONS,
  MAX_PROGRESS_TOKEN,
  PROGRESS_NOTIFICATION,
  progressSinkFor,
  progressTokenOf,
} from "./src/runProgress.ts";
export {
  cutUnits,
  ENDED_KEPT_MS,
  MAX_ACTIVITY_TEXT,
  MAX_DIFFERENCE_IDS,
  MAX_ID_UNITS,
  MAX_RUNS,
  NOTICE_GAP_MS,
  type PreviewActivity,
  type RunActivity,
  RunActivityFeed,
  type RunHandle,
} from "./src/runActivity.ts";
export { CallPace, RUN_CALL_BURST, RUN_CALLS_PER_SECOND } from "./src/runPace.ts";
export { RUN_KEY_KEPT_MS, RUN_KEYS_PER_SESSION, RunKeyMemory } from "./src/runKeys.ts";
export { distance, forModel, MAX_SUGGESTION_DISTANCE, nearest } from "./src/modelErrors.ts";
export {
  type LandedChange,
  latestByBoard,
  NOTHING_MOVED,
  THREAD_MOVED_META,
  type ThreadDecision,
  type ThreadMove,
  type ThreadMoveNotice,
  threadMoveSentence,
  withThreadNotice,
} from "./src/threadMove.ts";
export {
  checkSentence,
  type DocumentContent,
  documentSentence,
  fileSentence,
  type ImageContent,
  imageSentence,
  type RenderedCheck,
  type RenderedDocument,
  type RenderedFile,
  type RenderOutcome,
  type RenderRunner,
  type TextFileContent,
} from "./src/renderTool.ts";
export {
  type AccessRequest,
  changesSomething,
  type FindRunner,
  GATEWAY_TOOLS,
  listTools,
  MAX_RESULT_CHARACTERS,
  mcpResult,
  type Tool,
  type ToolResult,
  type VaultRunner,
  type WindowRunner,
} from "./src/tools.ts";
export {
  type BoardDirectory,
  type BoardSummary,
  LIST_DESCRIPTION,
  type ProjectSummary,
} from "./src/boardDirectory.ts";
export { type SolveRunner } from "./src/noteSolve.ts";
export {
  type ActivityQuery,
  isThreadToolName,
  MAX_AGENT_ACTIVITY,
  THREAD_TOOLS,
  type ThreadRunner,
  ThreadToolRefusal,
  threadTools,
} from "./src/threadTools.ts";
export {
  DEFAULT_WRITE_BUDGET,
  MAX_KEPT_CONVERSATIONS,
  MAX_TRACKED_SPENDERS,
  WriteBudget,
  type WriteBudgetLimits,
  type WriteBudgetRefusal,
  type WriteLedgerRecord,
  type WriteLedgerStore,
  type WriteSpender,
  type WriteSpent,
} from "./src/writeBudget.ts";
export type { RunnerScope } from "./src/runnerScope.ts";
export type { WriteTicket } from "./src/heldWrites.ts";
