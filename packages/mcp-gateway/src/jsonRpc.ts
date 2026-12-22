/**
 * @module
 * JSON-RPC 2.0, the message format MCP is built on: requests that expect a response,
 * notifications that do not, and responses with a result or an error. Every message from a
 * client is read here before the gateway acts on it, and anything that is not exactly one of
 * these shapes is answered with a JSON-RPC error rather than thrown. The fields are read
 * through schemas from `@notorious/validation` (ADR-0045).
 */
import { cutText } from "@notorious/mcp-code-mode";
import {
  check,
  dictionary,
  is,
  literal,
  number,
  text,
  union,
  unknownValue,
} from "@notorious/validation";

/**
 * A request or notification id: text or a whole number. A notification has none.
 */
export type RequestId = string | number;

/**
 * A request from a client that expects a response.
 */
export interface Request {
  readonly id: RequestId;
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/**
 * A notification from a client: no id, no response.
 */
export interface Notification {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/**
 * A response the gateway sends.
 */
export type Response =
  | { readonly jsonrpc: "2.0"; readonly id: RequestId; readonly result: unknown }
  | {
    readonly jsonrpc: "2.0";
    readonly id: RequestId | null;
    readonly error: { readonly code: number; readonly message: string };
  };

/**
 * The error codes JSON-RPC defines.
 */
export const ERRORS = Object.freeze({
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
});

/**
 * The longest method name the gateway reads.
 */
const MAX_METHOD = 128;

/**
 * The longest text id the gateway reads.
 */
const MAX_ID = 256;

/**
 * A message from a client, read: a request, a notification, a response to something the
 * gateway sent (which it ignores), or an error to send back.
 */
export type Incoming =
  | { readonly kind: "request"; readonly request: Request }
  | { readonly kind: "notification"; readonly notification: Notification }
  | { readonly kind: "response" }
  | { readonly kind: "invalid"; readonly response: Response };

/**
 * A JSON-RPC error response.
 */
export function errorResponse(id: RequestId | null, code: number, message: string): Response {
  return { jsonrpc: "2.0", id, error: { code, message: cutText(message, 2_000) } };
}

/**
 * A JSON-RPC result response.
 */
export function resultResponse(id: RequestId, result: unknown): Response {
  return { jsonrpc: "2.0", id, result };
}

/**
 * The most fields a message or its parameters may hold. MCP's largest messages hold five.
 */
const MAX_FIELDS = 64;

/**
 * A message: one plain JSON object. MCP sends one message per request, so a JSON-RPC batch
 * (an array) is refused.
 */
const MESSAGE = dictionary(unknownValue(), { max: MAX_FIELDS });

/**
 * The protocol version every message names.
 */
const VERSION = literal("2.0");

/**
 * An id: text of a sane length, or a safe whole number.
 */
const REQUEST_ID = union([
  text({ max: MAX_ID }),
  number({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER, whole: true }),
]);

/**
 * A method name.
 */
const METHOD = text({ min: 1, max: MAX_METHOD });

/**
 * A request's or notification's parameters: an object, read further by the method it is for.
 */
const PARAMETERS = dictionary(unknownValue(), { max: MAX_FIELDS });

/**
 * Reads one parsed JSON value from a client. Each step reads one field through its schema, so
 * a refusal names the first field that is wrong, in the order JSON-RPC defines them.
 */
export function readIncoming(value: unknown): Incoming {
  const invalid = (id: RequestId | null, message: string): Incoming => ({
    kind: "invalid",
    response: errorResponse(id, ERRORS.invalidRequest, message),
  });
  const message = check(MESSAGE, value);
  if (!message.ok) return invalid(null, "a message is one JSON-RPC object");
  const fields = message.value;
  if (!is(VERSION, fields["jsonrpc"])) return invalid(null, `jsonrpc must be "2.0"`);
  const hasId = Object.hasOwn(fields, "id");
  const id = check(REQUEST_ID, fields["id"]);
  if (hasId && !id.ok) return invalid(null, "id must be text or a whole number");
  const known = hasId && id.ok ? id.value : null;
  // A response to a request the gateway sent; the gateway sends none that need one.
  if (!Object.hasOwn(fields, "method")) {
    return hasId ? { kind: "response" } : invalid(null, "a message needs a method");
  }
  const method = check(METHOD, fields["method"]);
  if (!method.ok) return invalid(known, "method must be a short name");
  const params = check(PARAMETERS, Object.hasOwn(fields, "params") ? fields["params"] : {});
  if (!params.ok) return invalid(known, "params must be an object");
  const read = { method: method.value, params: params.value };
  if (known === null) return { kind: "notification", notification: read };
  return { kind: "request", request: { id: known, ...read } };
}
