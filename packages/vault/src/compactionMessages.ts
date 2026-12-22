/**
 * @module
 * The messages between the vault worker and a compaction worker (ADR-0414 §6, #1765): one request
 * with a document's files as bytes, and one answer, the rebuilt state or the error in its wire
 * form. Each side reads what it is sent through a schema.
 */
import {
  boolean,
  bytes,
  list,
  literal,
  number,
  object,
  oneOf,
  optional,
  unknownValue,
  variant,
} from "@notorious/validation";
import { MAX_BLOB_BYTES } from "@notorious/model";

/**
 * The most files of one kind a request carries: far past any document's chunk count before a
 * compaction is due, so a request past it is refused rather than read.
 */
export const MAX_COMPACTION_FILES = 100_000;

/**
 * One file's bytes, as large as the CRDT reads in one piece.
 */
const FILE = bytes({ max: MAX_BLOB_BYTES });

/**
 * The files of one document, as the vault worker sends them.
 */
export const COMPACTION_REQUEST = object({
  type: literal("compaction.rebuild"),
  snapshots: list(FILE, { max: MAX_COMPACTION_FILES }),
  claimed: list(FILE, { max: MAX_COMPACTION_FILES }),
  chunks: list(FILE, { max: MAX_COMPACTION_FILES }),
  candidates: optional(list(FILE, { max: MAX_COMPACTION_FILES })),
  inspectOnly: optional(boolean()),
});

/**
 * What a compaction worker answers: the state and its route, or the error that stopped it.
 */
export const COMPACTION_REPLY = variant("type", [
  object({
    type: literal("compaction.rebuilt"),
    state: FILE,
    route: oneOf(["canonical", "binary"]),
    unreadable: list(number({ min: 0, max: MAX_COMPACTION_FILES, whole: true }), {
      max: MAX_COMPACTION_FILES,
    }),
    included: optional(list(boolean(), { max: MAX_COMPACTION_FILES })),
    heldByBest: optional(list(boolean(), { max: MAX_COMPACTION_FILES })),
  }),
  object({ type: literal("compaction.failed"), error: unknownValue() }),
]);

/**
 * A compaction asked of the core over the port handed to the vault worker: the request's id, then
 * the files as the worker takes them (`COMPACTION_REQUEST`, with the id beside them).
 */
export const COMPACTION_ASK = object({
  type: literal("compaction.request"),
  id: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  snapshots: list(FILE, { max: MAX_COMPACTION_FILES }),
  claimed: list(FILE, { max: MAX_COMPACTION_FILES }),
  chunks: list(FILE, { max: MAX_COMPACTION_FILES }),
});

/**
 * The core's answer to a compaction asked on the port: the request's id and the worker's reply.
 */
export const COMPACTION_ANSWER = object({
  type: literal("compaction.answer"),
  id: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  reply: COMPACTION_REPLY,
});
