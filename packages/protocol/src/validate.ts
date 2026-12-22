/**
 * @module
 *
 * Reads the untrusted messages the core and its threads exchange, through the schemas in
 * `messages.ts`. A message is looked at for its `type` first, so an unknown type is refused as
 * one, and then read in full by the schema for that type.
 */
import type { NotoriousError } from "@notorious/validation/errors";
import { check, fieldsOf, type Schema, text } from "@notorious/validation";
import {
  ERROR_REPLY,
  type ErrorReply,
  MAX_MESSAGE_LENGTH,
  MESSAGE_ID,
  PING_REQUEST,
  PONG_REPLY,
  type ProtocolErrorCode,
  type WorkerReply,
  type WorkerRequest,
} from "./messages.ts";
import { ok, type ParseResult, refuse } from "./result.ts";
import { toWire } from "@notorious/validation/errors";

export { MAX_MESSAGE_LENGTH };

/**
 * The `type` of a message, read without reading anything else in it.
 */
const TYPE_FIELD = fieldsOf({ type: text({ max: 100_000 }) });

/**
 * The `id` of a message, read without reading anything else in it.
 */
const ID_FIELD = fieldsOf({ id: MESSAGE_ID });

/**
 * True for an integer id a message can carry: 0 to 2^53 - 1.
 */
export function isMessageId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Reads the `type` of an untrusted message without trusting anything else in it.
 */
function readType(value: unknown): string | undefined {
  const read = check(TYPE_FIELD, value);
  return read.ok ? read.value.type : undefined;
}

/**
 * Reads the `id` of an untrusted message, or null when it has no valid id.
 */
export function readMessageId(value: unknown): number | null {
  const read = check(ID_FIELD, value);
  return read.ok ? read.value.id : null;
}

/**
 * Reads `value` in full with the schema for its `type`, naming the first problem.
 */
function readAs<Message>(schema: Schema<Message>, value: unknown, type: string) {
  const read = check(schema, value, type);
  return read.ok
    ? ok(read.value)
    : refuse<Message>("invalid_message", `${read.problem.path}: ${read.problem.message}`);
}

/**
 * The refusal of a type no reader knows, naming it cut short.
 */
function unknownType<Message>(kind: string, type: string): ParseResult<Message> {
  return refuse("unknown_type", `unknown ${kind} type ${JSON.stringify(type.slice(0, 64))}`);
}

/**
 * Reads an untrusted message sent to a thread.
 */
export function parseWorkerRequest(value: unknown): ParseResult<WorkerRequest> {
  const type = readType(value);
  if (type === undefined) return refuse("invalid_message", "a message needs a text type");
  if (type === "ping") return readAs(PING_REQUEST, value, type);
  return unknownType("message", type);
}

/**
 * Reads an untrusted message sent back by a thread.
 */
export function parseWorkerReply(value: unknown): ParseResult<WorkerReply> {
  const type = readType(value);
  if (type === undefined) return refuse("invalid_message", "a reply needs a text type");
  if (type === "pong") return readAs(PONG_REPLY, value, type);
  if (type === "error") return readAs(ERROR_REPLY, value, type);
  return unknownType("reply", type);
}

/**
 * Builds an error reply, cutting the message to the allowed length without breaking a
 * character in two, so the reply always reads back through `ERROR_REPLY`. The typed error behind
 * it, when given, goes with it in its wire form (ADR-0321).
 */
export function errorReply(
  id: number | null,
  code: ProtocolErrorCode,
  message: string,
  error?: NotoriousError,
): ErrorReply {
  const cut = message.toWellFormed().slice(0, MAX_MESSAGE_LENGTH);
  return {
    type: "error",
    id,
    code,
    message: cut.isWellFormed() ? cut : cut.slice(0, -1),
    ...(error === undefined ? {} : { error: toWire(error) }),
  };
}
