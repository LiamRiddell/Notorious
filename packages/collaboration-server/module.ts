/**
 * @module
 * @notorious/collaboration-server. See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/collaboration-server";

/**
 * The module the core starts for a `board` thread.
 */
export const BOARD_WORKER_URL: URL = new URL("./src/worker.ts", import.meta.url);

/**
 * The module the core starts for a `content` thread: the content actors of the documents placed
 * on it (ADR-0436).
 */
export const CONTENT_WORKER_URL: URL = new URL("./src/contentWorker.ts", import.meta.url);

export {
  type ActorClient,
  BATCH_MS,
  MAX_PLANNED_RUNS,
  RATE_BURST,
  RATE_PER_SECOND,
  READ_AHEAD_MIN_BLOCKS,
  READ_AHEAD_PAUSE_MS,
  READ_AHEAD_SLICE_MS,
} from "./src/actorTypes.ts";
export { type ActorOptions } from "./src/actorOptions.ts";
export { BoardActor } from "./src/boardActor.ts";
export { type ActorClock, REAL_CLOCK, type Schedule } from "./src/actorClock.ts";
export { BoardTransaction, TRANSACTION_IDLE_MS } from "./src/boardTransaction.ts";
export { storedLockReason } from "./src/editLease.ts";
export {
  readRelationshipsMessage,
  RELATIONSHIPS_MESSAGE,
  RELATIONSHIPS_MESSAGE_SCHEMA,
  relationshipsMessage,
} from "./src/relationshipsReport.ts";
export {
  BoardRelationships,
  RELATIONSHIP_SAVE_PAUSE_MS,
  type RelationshipStore,
} from "./src/boardRelationships.ts";
export {
  MAX_PENDING_MENTIONS,
  mentionsIn,
  type PendingMention,
  touchesComments,
} from "./src/mentions.ts";
export {
  AGENT_IDLE_MS,
  AGENT_LEASE_MS,
  AGENT_MAX_HOLD_MS,
  EDITING_IDLE_MS,
  type Hierarchy,
  type LockRefusal,
  LockTable,
} from "./src/locks.ts";
export { addedBlocks, OperationError } from "./src/operationBlocks.ts";
export { applyOperations, checkOperations, refuseCut, textRunOf } from "./src/applyOperations.ts";
export { touchedBlocks } from "./src/touchedBlocks.ts";
export {
  type Entry,
  type EntryPlace,
  MAX_GROUP_OPERATIONS,
  MAX_UNDO,
  type RecordPlace,
  textBlocksOf,
  WriterHistory,
} from "./src/history.ts";
export { planRun } from "./src/run.ts";
export {
  CollaborationServer,
  DRAIN_BATCH,
  DRAIN_MS,
  MAX_QUEUED_PER_CONNECTION,
  MAX_SESSIONS,
  nextTurn,
  QUEUE_FULL_RETRY_MS,
  type ServerOptions,
  TICK_MS,
  UNHANDLED_MESSAGE,
} from "./src/server.ts";
export {
  CollaborationClient,
  CONNECTION_ENDED,
  type Reply,
  REPLY_DEADLINE_MS,
} from "./src/client.ts";
export { BoardSink, type SinkPort } from "./src/sink.ts";
export {
  BOARD_SUMMARY_SCHEMA,
  type BoardSummary,
  MAX_TILES,
  summarize,
  type SummaryTile,
  TILE_TONES,
  tilesOf,
  type TileTone,
} from "./src/boardSummary.ts";
export {
  SUMMARY_DELAY_MS,
  SUMMARY_MESSAGE,
  SUMMARY_MESSAGE_SCHEMA,
  type SummaryMessage,
  type SummaryTimer,
  SummaryWatcher,
  type SummaryWatcherOptions,
} from "./src/summaryWatcher.ts";
export {
  CLOSE,
  inProcessPair,
  type PortLike,
  portTransport,
  type Transport,
} from "@notorious/protocol";

/**
 * The module the core starts for a `history` thread.
 */
export const HISTORY_WORKER_URL: URL = new URL("./src/replayWorker.ts", import.meta.url);

export {
  CONNECTIONS_MESSAGE,
  CONNECTIONS_MESSAGE_SCHEMA,
  connectionsMessage,
} from "./src/connectionsReport.ts";
export {
  ACTIVITY_MESSAGE,
  ACTIVITY_MESSAGE_SCHEMA,
  activityMessage,
  MAX_ACTIVITY_CHANGES,
} from "./src/activityReport.ts";
export {
  type CausalRestore,
  causalRestore,
  type DocumentChanges,
  groupedHistory,
  type HistoryItem,
  type HistoryPart,
  type LeftDocument,
  type RestoreChoice,
} from "./src/documentHistory.ts";
export {
  type CommitAuthorship,
  MAX_KEPT_MESSAGE,
  type OpenStep,
  readCommitGroup,
  readCommitMessage,
  stepOf,
  threadOf,
  writeCommitMessage,
} from "./src/commitMessage.ts";
export { type ChangedQuestion, changedSince } from "./src/changedSince.ts";
export {
  lastAtOrBefore,
  spliceBetween,
  TEXT_CHECKPOINT,
  TextTrack,
  ValueTrack,
} from "./src/replayTracks.ts";
export {
  type ChangeTouched,
  ReplayIndex,
  type ResolvedPoint,
  TIME_ROUNDING_MS,
  type Touched,
} from "./src/replayIndex.ts";
export {
  type ComparisonContent,
  type FrameContent,
  FULL_FRAME_BLOCKS,
  ReplaySession,
} from "./src/replaySession.ts";
export {
  BUILD_SLICE,
  KEPT_HISTORIES,
  type Later,
  messageTurn,
  ReplayHost,
} from "./src/replayHost.ts";
export { OPEN_TIMEOUT_MS, ReplayClient } from "./src/replayClient.ts";
export { textCalls, textPieces } from "./src/discardWriting.ts";
export { type DiscardPlan } from "./src/discardPlan.ts";
export { planDiscard } from "./src/threadDiscard.ts";
export {
  planRestore,
  type RestoreCounts,
  restoreNote,
  type RestorePlan,
} from "./src/boardRestore.ts";
export {
  type AuthorUndoPlan,
  planAuthorUndo,
  type UndoAuthor,
  undoAuthorNote,
} from "./src/boardAuthorUndo.ts";
export {
  ContentActor,
  type ContentActorOptions,
  type ContentOutcome,
  type ContentWriter,
  MAX_CONTENT_UNDO,
  updateRequiredMessage,
} from "./src/contentActor.ts";
export {
  ContentDocuments,
  type ContentOpening,
  ContentOpenRefused,
  type ContentPersist,
  ContentTokenRefused,
  MAX_EDIT_TOKENS,
  MAX_HOSTED_DOCUMENTS,
} from "./src/contentDocuments.ts";
export {
  CONTENT_MESSAGE_TYPES,
  type ContentMessage,
  type EditAnswer,
  MAX_CONTENT_STATE,
  readContentMessage,
} from "./src/contentMessages.ts";
export {
  ContentQueries,
  type ContentQueriesOptions,
  type ContentViewer,
  MAX_EMBED_DEPTH,
} from "./src/contentQueries.ts";
export { MAX_STEP_LABEL, runLabel, type TitleSource } from "./src/stepLabels.ts";
export {
  ContentSearchFeed,
  contentVersionName,
  type FedDocument,
  needsOpenFeed,
  SEARCH_FEED_PAUSE_MS,
  type SearchEntriesNotice,
} from "./src/contentSearchFeed.ts";
export { POINTER_REFUSAL } from "./src/pointerGate.ts";
