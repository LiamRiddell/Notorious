/**
 * @module
 *
 * The comment threads' records, summaries, pages and messages.
 */
import type { InferReadonly } from "@notorious/validation";
import { MAX_REFUSAL_MESSAGE, THREAD_ID_PATTERN } from "./collaboration.ts";
import { boolean, list, nullable, object, oneOf, optional, text } from "./schema.ts";
import { ACTIVITY_AUTHOR, COUNT, ID } from "./coreAppEntries.ts";
import { LEFT_OUT_NAMES, PICTURES_LEFT_OUT } from "./coreAppExport.ts";

/**
 * Where a thread's work stands (ADR-0058): `open` until someone accepts or discards it,
 * `accepted` once its work is kept as it is, and `discarded` once its work was taken back.
 */
export const THREAD_STATES = ["open", "accepted", "discarded"] as const;

/**
 * Where one thread's work stands: what `vault.thread.accept` answers, and what the activity
 * log says of each thread it lists.
 */
export const THREAD_STATE = object({
  thread: text({ max: 64, pattern: THREAD_ID_PATTERN }),
  state: oneOf(THREAD_STATES),
  stateAt: nullable(COUNT),
});

/**
 * The most records one `vault.threads.record` carries: one batch of reported changes.
 */
export const MAX_THREAD_RECORDS = 1_000;

/**
 * The most threads one listing of the vault's thread index holds, latest first.
 */
export const MAX_THREAD_SUMMARIES = 500;

/**
 * The most boards one thread's summary names, latest first.
 */
export const MAX_THREAD_SUMMARY_BOARDS = 1_000;

const THREAD = text({ max: 64, pattern: THREAD_ID_PATTERN });

/**
 * A change kept in the vault's thread index: the thread it was made in, who made it, the
 * board and when (ADR-0053).
 */
export const THREAD_RECORD = object({
  thread: THREAD,
  author: nullable(ACTIVITY_AUTHOR),
  board: ID,
  at: COUNT,
});

/**
 * One thread as the vault's thread index holds it: who works in it, when it started and last
 * changed something, the boards it changed, the most recent first, and where its work stands,
 * with when that last changed (null while it is open).
 */
export const THREAD_SUMMARY = object({
  id: THREAD,
  author: nullable(ACTIVITY_AUTHOR),
  startedAt: COUNT,
  lastAt: COUNT,
  boards: list(ID, { max: MAX_THREAD_SUMMARY_BOARDS }),
  state: oneOf(THREAD_STATES),
  stateAt: nullable(COUNT),
});

/**
 * A listing of the vault's thread index, latest first.
 */
export const THREAD_SUMMARIES = list(THREAD_SUMMARY, { max: MAX_THREAD_SUMMARIES });

/**
 * The most characters one message posted to a thread holds.
 */
export const MAX_THREAD_MESSAGE = 10_000;

/**
 * The most messages one thread keeps; a post past it is refused, since a thread that long is
 * better started again.
 */
export const MAX_THREAD_MESSAGES = 10_000;

/**
 * The most messages one read of a thread answers.
 */
export const MAX_THREAD_PAGE = 200;

/**
 * What a thread message is: the request that started the thread, or a message posted to it.
 */
export const THREAD_MESSAGE_KINDS = ["request", "message"] as const;

/**
 * One message in a thread (ADR-0056): its id, who posted it, when, whether it is the request
 * that started the thread, and its text.
 */
export const THREAD_MESSAGE = object({
  id: ID,
  author: ACTIVITY_AUTHOR,
  at: COUNT,
  kind: oneOf(THREAD_MESSAGE_KINDS),
  text: text({ min: 1, max: MAX_THREAD_MESSAGE }),
});

/**
 * A page of a thread's messages, oldest first, and whether earlier ones remain.
 */
export const THREAD_PAGE = object({
  messages: list(THREAD_MESSAGE, { max: MAX_THREAD_PAGE }),
  more: boolean(),
});

/**
 * How many of a thread's latest messages its topic's snapshot carries; the page reads older
 * ones with `thread.read`.
 */
export const THREAD_SNAPSHOT_PAGE = 50;

/**
 * The first event on a `thread/<id>` topic: the thread's latest messages, oldest first, and
 * whether earlier ones remain.
 */
export const THREAD_SNAPSHOT = object({
  thread: THREAD,
  messages: list(THREAD_MESSAGE, { max: MAX_THREAD_PAGE }),
  more: boolean(),
});

/**
 * A message just posted to a thread, by the person or an agent.
 */
export const THREAD_MESSAGE_POSTED = object({ thread: THREAD, message: THREAD_MESSAGE });

/**
 * One thread message, typed from `THREAD_MESSAGE`.
 */
export type ThreadMessageView = InferReadonly<typeof THREAD_MESSAGE>;

/**
 * A page of a thread's messages, typed from `THREAD_PAGE`.
 */
export type ThreadPageView = InferReadonly<typeof THREAD_PAGE>;

/**
 * A change kept in the thread index, typed from `THREAD_RECORD`.
 */
export type ThreadRecordView = InferReadonly<typeof THREAD_RECORD>;

/**
 * Where one thread's work stands, typed from `THREAD_STATE`.
 */
export type ThreadStateView = InferReadonly<typeof THREAD_STATE>;

/**
 * One thread of the index, typed from `THREAD_SUMMARY`.
 */
export type ThreadSummaryView = InferReadonly<typeof THREAD_SUMMARY>;

/**
 * What taking a thread's work back did on one board: how many of the board's changes were the
 * thread's, how many blocks and connectors went back, how many stayed because another writer
 * changed them since, and why the board refused the discard, or null when it took it. A block it
 * added back without a tag the board no longer has, or on Default because its layer is gone or
 * locked, names that tag in `tagsLeftOut` or that layer in `layersLeftOut`, each left out when
 * there is none (#834). The reactions of other people on a block it added back are not put back,
 * since a reaction is its reactor's own; their number is `reactionsLeftOut`, left out when none
 * (#894, ADR-0184).
 */
const THREAD_DISCARD_BOARD = object({
  board: ID,
  changes: COUNT,
  restored: COUNT,
  kept: COUNT,
  refused: nullable(text({ max: MAX_REFUSAL_MESSAGE })),
  tagsLeftOut: optional(LEFT_OUT_NAMES),
  layersLeftOut: optional(LEFT_OUT_NAMES),
  reactionsLeftOut: optional(COUNT),
  picturesLeftOut: optional(PICTURES_LEFT_OUT),
});

/**
 * What `vault.thread.discard` answers: the thread, what happened on each board it changed, and
 * the totals (ADR-0055).
 */
export const THREAD_DISCARDED = object({
  thread: THREAD,
  boards: list(THREAD_DISCARD_BOARD, { max: MAX_THREAD_SUMMARY_BOARDS }),
  restored: COUNT,
  kept: COUNT,
});

/**
 * What taking a thread's work back did, typed from `THREAD_DISCARDED`.
 */
export type ThreadDiscardedView = InferReadonly<typeof THREAD_DISCARDED>;
