import { type ErrorCodeOf, IOError } from "@notorious/validation/errors";
import type { ProtocolErrorCode } from "./messages.ts";

/**
 * A refusal with a code and a message a person can read.
 */
export interface ProtocolProblem {
  readonly code: ProtocolErrorCode;
  readonly message: string;
}

/**
 * The outcome of reading an untrusted message: the typed value, or why it was refused.
 */
export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: ProtocolProblem };

/**
 * Builds a successful result.
 */
export function ok<T>(value: T): ParseResult<T> {
  return { ok: true, value };
}

/**
 * Builds a refusal.
 */
export function refuse<T>(code: ProtocolErrorCode, message: string): ParseResult<T> {
  return { ok: false, problem: { code, message } };
}

/**
 * The registered code of each reason a channel refuses (ADR-0321): a thread that stopped or
 * stayed silent is the supervisor's to restart, and the rest are honest refusals.
 */
const CODE_OF_REASON: Readonly<Record<ProtocolErrorCode, ErrorCodeOf<"IOError">>> = {
  closed: "worker.failed",
  timeout: "worker.silent",
  invalid_message: "worker.refused",
  unknown_type: "worker.refused",
  handler_failed: "worker.refused",
  newer_format: "worker.refused",
};

/**
 * An error thrown by a channel, carrying the protocol's reason (`closed`, `timeout` and the
 * rest, as the wire says it) beside its registered code. A channel to another thread that
 * failed is an `IOError`, as a broken pipe is in .NET.
 */
export class ProtocolError extends IOError {
  /**
   * Why the channel refused, in the protocol's words.
   */
  readonly reason: ProtocolErrorCode;

  constructor(reason: ProtocolErrorCode, message: string, options: { cause?: unknown } = {}) {
    super({ code: CODE_OF_REASON[reason], message, ...options, context: { reason } });
    this.name = "ProtocolError";
    this.reason = reason;
  }
}
