/**
 * @module
 * What a command that works across many blocks tells its writer beyond "done" (#1252): how much
 * it changed, and which blocks and connectors it left alone and why. `board.text.replace` is the
 * first; any command that must skip what a lock protects can report the same way. The board
 * works it out while the command is planned, so the answer is about the very change it made.
 *
 * ```mermaid
 * flowchart LR
 *   PLAN["The command plans against the board"] --> KEEP["Changes what it may"]
 *   PLAN --> SKIP["Names what it left: locked, held, too long"]
 *   KEEP --> DONE["done: seq, replaced"]
 *   SKIP --> DONE
 *   DONE --> WRITER["The person's status line, the agent's tool result"]
 * ```
 */
import {
  type InferReadonly,
  list,
  number,
  object,
  oneOf,
  optional,
  text,
} from "@notorious/validation";
import { ITEM_ID_PATTERN } from "./collaboration.ts";
import { LOCK_OWNER } from "./blockLock.ts";

/**
 * Why a command left an item alone: it is locked in place (or on a locked layer), another
 * writer holds it right now, or the change would make its text longer than it can hold.
 */
export const SKIP_REASONS = Object.freeze(["locked", "held", "too_long"] as const);

/**
 * Why a command left an item alone.
 */
export type SkipReason = (typeof SKIP_REASONS)[number];

/**
 * The most skipped items an answer names one by one; the count says how many in all.
 */
export const MAX_SKIPPED_LISTED = 1_000;

/**
 * One item a command left alone: its id, its kind (a block kind, or `connector`), why, and for a
 * lock who holds it, when that is known.
 */
export const SKIPPED_ITEM = object({
  id: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  kind: text({ max: 64 }),
  reason: oneOf(SKIP_REASONS),
  by: optional(LOCK_OWNER),
});

/**
 * One item a command left alone.
 */
export type SkippedItem = InferReadonly<typeof SKIPPED_ITEM>;

/**
 * The items a command left alone, at most MAX_SKIPPED_LISTED of them.
 */
export const SKIPPED_ITEMS = list(SKIPPED_ITEM, { max: MAX_SKIPPED_LISTED });

/**
 * What a replace changed: how many times the words were replaced, in how many blocks and
 * connectors, and how many items it left alone in all (which may be more than are listed).
 */
export const REPLACED = object({
  occurrences: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  items: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  skipped: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * What a replace changed.
 */
export type Replaced = InferReadonly<typeof REPLACED>;
