/**
 * @module
 * Reads the history worker's messages (replay.ts) from untrusted values. The worker reads
 * every request through `parseReplayRequest` before it acts, and the core reads every reply
 * through `parseReplayReply`. Each message type has its schema in replay.ts: a plain object
 * with exactly the fields its type allows, every id, number and text checked and every list
 * bounded. Anything else is refused with a code and a message a person can read.
 */
import { check, fieldsOf, type Schema, text } from "@notorious/validation";
import {
  REPLAY_AUTHOR_UNDONE_REPLY,
  REPLAY_CHANGED_REPLY,
  REPLAY_CHANGED_REQUEST,
  REPLAY_CLOSE_REQUEST,
  REPLAY_CLOSED_REPLY,
  REPLAY_COMPARE_REQUEST,
  REPLAY_COMPARED_REPLY,
  REPLAY_DISCARD_REQUEST,
  REPLAY_DISCARDED_REPLY,
  REPLAY_FRAME_REPLY,
  REPLAY_OPEN_REQUEST,
  REPLAY_OPENED_REPLY,
  REPLAY_RESTORE_REQUEST,
  REPLAY_RESTORED_REPLY,
  REPLAY_SEEK_REQUEST,
  REPLAY_SUPERSEDED_REPLY,
  REPLAY_TIMELINE_REPLY,
  REPLAY_TIMELINE_REQUEST,
  REPLAY_UNDO_AUTHOR_REQUEST,
  type ReplayReply,
  type ReplayRequest,
} from "./replay.ts";
import { ok, type ParseResult, refuse } from "./result.ts";

/**
 * The schema for each request type. A `Map`, so a type named after an inherited property
 * (`constructor`) finds nothing.
 */
const REQUESTS: ReadonlyMap<string, Schema<ReplayRequest>> = new Map<
  string,
  Schema<ReplayRequest>
>([
  ["replay.open", REPLAY_OPEN_REQUEST],
  ["replay.timeline", REPLAY_TIMELINE_REQUEST],
  ["replay.seek", REPLAY_SEEK_REQUEST],
  ["replay.compare", REPLAY_COMPARE_REQUEST],
  ["replay.discard", REPLAY_DISCARD_REQUEST],
  ["replay.restore", REPLAY_RESTORE_REQUEST],
  ["replay.undoAuthor", REPLAY_UNDO_AUTHOR_REQUEST],
  ["replay.changed", REPLAY_CHANGED_REQUEST],
  ["replay.close", REPLAY_CLOSE_REQUEST],
]);

/**
 * The schema for each reply type.
 */
const REPLIES: ReadonlyMap<string, Schema<ReplayReply>> = new Map<string, Schema<ReplayReply>>([
  ["replay.opened", REPLAY_OPENED_REPLY],
  ["replay.timeline", REPLAY_TIMELINE_REPLY],
  ["replay.frame", REPLAY_FRAME_REPLY],
  ["replay.compared", REPLAY_COMPARED_REPLY],
  ["replay.discarded", REPLAY_DISCARDED_REPLY],
  ["replay.restored", REPLAY_RESTORED_REPLY],
  ["replay.authorUndone", REPLAY_AUTHOR_UNDONE_REPLY],
  ["replay.changed", REPLAY_CHANGED_REPLY],
  ["replay.superseded", REPLAY_SUPERSEDED_REPLY],
  ["replay.closed", REPLAY_CLOSED_REPLY],
]);

/**
 * The `type` of a message, read without reading anything else in it.
 */
const TYPE_FIELD = fieldsOf({ type: text({ max: 100_000 }) });

/**
 * The `type` of an untrusted message, read without trusting anything else in it.
 */
function readType(value: unknown): string | undefined {
  const read = check(TYPE_FIELD, value);
  return read.ok ? read.value.type : undefined;
}

/**
 * Reads `value` with the schema `schemas` holds for its type, refusing a type it does not hold
 * as unknown and any other problem as an invalid message naming the field at fault.
 */
function readTyped<Message>(
  schemas: ReadonlyMap<string, Schema<Message>>,
  value: unknown,
  kind: string,
): ParseResult<Message> {
  const type = readType(value);
  if (type === undefined) return refuse("invalid_message", `a ${kind} needs a text type`);
  const schema = schemas.get(type);
  if (schema === undefined) {
    return refuse("unknown_type", `unknown ${kind} type ${JSON.stringify(type.slice(0, 64))}`);
  }
  const read = check(schema, value, type);
  return read.ok
    ? ok(read.value)
    : refuse("invalid_message", `${read.problem.path}: ${read.problem.message}`);
}

/**
 * True when an untrusted message names one of the history worker's own request types, so the
 * worker can tell its messages from the core's pings before reading them.
 */
export function isReplayRequestType(value: unknown): boolean {
  const type = readType(value);
  return type !== undefined && type.startsWith("replay.");
}

/**
 * Reads an untrusted request to the history worker.
 */
export function parseReplayRequest(value: unknown): ParseResult<ReplayRequest> {
  return readTyped(REQUESTS, value, "request");
}

/**
 * Reads an untrusted reply from the history worker. Pongs and error replies are read by the
 * worker channel, not here.
 */
export function parseReplayReply(value: unknown): ParseResult<ReplayReply> {
  return readTyped(REPLIES, value, "reply");
}
