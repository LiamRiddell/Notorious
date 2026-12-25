/**
 * @module
 *
 * The activity feed's records and pages.
 */
import type { InferReadonly } from "@notorious/validation";
import { ITEM_ID_PATTERN, MAX_NOTE, THREAD_ID_PATTERN } from "./collaboration.ts";
import { CHANGE_COUNTS } from "./replay.ts";
import { list, nullable, object, text } from "./schema.ts";
import { ACTIVITY_AUTHOR, COUNT, ID } from "./coreAppEntries.ts";
import { THREAD_STATE } from "./coreAppThreads.ts";

/**
 * The most block ids one activity entry lists; `blockCount` says how many the change touched.
 */
export const MAX_ACTIVITY_BLOCKS = 50;

/**
 * The most entries one `activity.list` answer or `activity.snapshot` holds.
 */
export const MAX_ACTIVITY_PAGE = 500;

/**
 * The fields of one committed change, as the board worker reports it to the core.
 */
const CHANGE_FIELDS = {
  board: ID,
  /**
   * The change's number on its board, from the board actor.
   */
  seq: COUNT,
  /**
   * When the board actor committed it, in milliseconds since 1970.
   */
  at: COUNT,
  /**
   * Who made it, or null for a change with no writer (a migration).
   */
  author: nullable(ACTIVITY_AUTHOR),
  /**
   * The thread it belongs to, or null for a person's own edits.
   */
  thread: nullable(text({ max: 64, pattern: THREAD_ID_PATTERN })),
  note: nullable(text({ max: MAX_NOTE })),
  blocks: list(text({ max: 64, pattern: ITEM_ID_PATTERN }), { max: MAX_ACTIVITY_BLOCKS }),
  blockCount: COUNT,
  /**
   * How many blocks and connectors it added, changed and removed, as `replay.timeline` counts them.
   */
  counts: CHANGE_COUNTS,
} as const;

/**
 * One committed change, as a board worker reports it to the core.
 */
export const ACTIVITY_CHANGE = object(CHANGE_FIELDS);

/**
 * One entry of a vault's activity stream: a committed change and its number in the stream,
 * which only grows while the core runs.
 */
export const ACTIVITY_ENTRY = object({ id: COUNT, ...CHANGE_FIELDS });

/**
 * The data of an `activity.snapshot` event: the vault's latest entries, newest last.
 */
export const ACTIVITY_SNAPSHOT = object({
  vault: ID,
  entries: list(ACTIVITY_ENTRY, { max: MAX_ACTIVITY_PAGE }),
});

/**
 * The data of an `activity.added` event: the entries one batch of changes added, newest last.
 */
export const ACTIVITY_ADDED = object({
  entries: list(ACTIVITY_ENTRY, { max: MAX_ACTIVITY_PAGE }),
});

/**
 * What `activity.list` answers: the entries the filter matched, newest first, the threads
 * that changed the board asked about (most recent first), or every thread in the stream when
 * no board was named, and where each of those threads' work stands, in the same order.
 */
export const ACTIVITY_LISTED = object({
  entries: list(ACTIVITY_ENTRY, { max: MAX_ACTIVITY_PAGE }),
  threads: list(text({ max: 64, pattern: THREAD_ID_PATTERN }), { max: MAX_ACTIVITY_PAGE }),
  states: list(THREAD_STATE, { max: MAX_ACTIVITY_PAGE }),
});

/**
 * One committed change as a board worker reports it, typed from `ACTIVITY_CHANGE`.
 */
export type ActivityChange = InferReadonly<typeof ACTIVITY_CHANGE>;

/**
 * One entry of a vault's activity stream, typed from `ACTIVITY_ENTRY`.
 */
export type ActivityEntry = InferReadonly<typeof ACTIVITY_ENTRY>;
