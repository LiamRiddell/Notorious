/**
 * @module
 *
 * The messages the core and its threads exchange, each described once as a schema. The types
 * are inferred from the schemas, so what a reader accepts and what the code may assume cannot
 * drift apart.
 */
import {
  type Infer,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  text,
  unknownValue,
} from "@notorious/validation";
import { THREAD_ROLES } from "./threads.ts";

/**
 * The Deno permissions a thread reports, so the core can check its fence.
 */
export const PERMISSION_NAMES = ["read", "write", "net", "env", "run", "ffi", "sys"] as const;

/**
 * One Deno permission name.
 */
export type PermissionName = (typeof PERMISSION_NAMES)[number];

/**
 * Whether a permission is granted in full ("full"), or held back, either completely or
 * down to some paths or hosts ("restricted"). Deno cannot tell those two apart from inside
 * a worker, and the fence only needs to know that nothing is granted in full.
 */
const PERMISSION_GRANT = oneOf(["full", "restricted"]);

/**
 * Whether one permission is granted in full or held back.
 */
export type PermissionGrant = Infer<typeof PERMISSION_GRANT>;

/**
 * The permissions a thread holds, one entry per permission name.
 */
export const PERMISSION_REPORT = object(
  {
    read: PERMISSION_GRANT,
    write: PERMISSION_GRANT,
    net: PERMISSION_GRANT,
    env: PERMISSION_GRANT,
    run: PERMISSION_GRANT,
    ffi: PERMISSION_GRANT,
    sys: PERMISSION_GRANT,
  } satisfies Record<PermissionName, typeof PERMISSION_GRANT>,
);

/**
 * The permissions a thread holds, one entry per permission name.
 */
export type PermissionReport = Infer<typeof PERMISSION_REPORT>;

/**
 * The longest message text a reply may carry.
 */
export const MAX_MESSAGE_LENGTH = 2_000;

/**
 * An id a message can carry: a whole number from 0 to 2^53 - 1.
 */
export const MESSAGE_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * Asks a thread to answer, proving it is alive and speaks this protocol.
 */
export const PING_REQUEST = object({ type: literal("ping"), id: MESSAGE_ID });

/**
 * Asks a thread to answer, proving it is alive and speaks this protocol.
 */
export type PingRequest = Infer<typeof PING_REQUEST>;

/**
 * A thread's answer to a ping: its role, the protocol version it speaks and its permissions.
 */
export const PONG_REPLY = object({
  type: literal("pong"),
  id: MESSAGE_ID,
  role: oneOf(THREAD_ROLES),
  protocol: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  permissions: PERMISSION_REPORT,
});

/**
 * A thread's answer to a ping.
 */
export type PongReply = Infer<typeof PONG_REPLY>;

/**
 * The reasons a message can be refused. `newer_format` is a board made by a newer Notorious than
 * this one, which opens read-only (#237, ADR-0109).
 */
export const PROTOCOL_ERROR_CODES = [
  "invalid_message",
  "unknown_type",
  "handler_failed",
  "timeout",
  "closed",
  "newer_format",
] as const;

/**
 * One reason a message was refused.
 */
export type ProtocolErrorCode = (typeof PROTOCOL_ERROR_CODES)[number];

/**
 * A thread's refusal of a message, with a reason a person can read. Its `id` is the id of the
 * request being refused, or null when the request had no readable id, or when the thread is
 * telling the core of an error nothing asked about, just before it stops. `error` is the typed
 * error behind it in its wire form (ADR-0321), read through `fromWire` on arrival
 * and never trusted before.
 */
export const ERROR_REPLY = object({
  type: literal("error"),
  id: nullable(MESSAGE_ID),
  code: oneOf(PROTOCOL_ERROR_CODES),
  message: text({ max: MAX_MESSAGE_LENGTH }),
  error: optional(unknownValue()),
});

/**
 * A thread's refusal of a message, with a reason a person can read.
 */
export type ErrorReply = Infer<typeof ERROR_REPLY>;

/**
 * Every message the core may send to a thread.
 */
export type WorkerRequest = PingRequest;

/**
 * Every message a thread may send back.
 */
export type WorkerReply = PongReply | ErrorReply;

/**
 * A thread's word that it is alive while one long task keeps it from reading the core's ping
 * (#1436, ADR-0032 addendum): it answers no request, so it carries no id, and it is sent at
 * most every PULSE_MS (`workerPulse.ts`).
 */
export const WORKING_NOTICE = object({ type: literal("working") });

/**
 * A thread's word that it is alive while one long task keeps it from reading the core's ping.
 */
export type WorkingNotice = Infer<typeof WORKING_NOTICE>;
