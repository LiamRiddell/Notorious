/**
 * @module
 *
 * Reading an error another thread sent (ADR-0321): its wire form is read through
 * `errorWireSchema()` and rebuilt, each link of its cause chain too, as the standard class its
 * code is registered to, with the name the sender gave. The class comes from the code, never
 * from the name the sender claims, and severity and recovery come from the registry, never from
 * the sender, so a forged error never passes as a real one. Part of the heavy errors module
 * (`@notorious/validation/errorReports`, ADR-0326).
 */
import { check } from "../reading.ts";
import {
  type ErrorCode,
  type ErrorCodeOf,
  type ErrorPart,
  isCodeOf,
  type StandardChildOf,
  standardClassOf,
  type StandardErrorName,
} from "./errorCodes.ts";
import {
  ArgumentError,
  ArgumentOutOfRangeError,
  CanceledError,
  ConflictError,
  DisposedError,
  FormatError,
  InvalidOperationError,
  IOError,
  LimitExceededError,
  NotFoundError,
  NotImplementedError,
  type NotoriousError,
  type NotoriousErrorOptions,
  NotSupportedError,
  TimeoutError,
  UnauthorizedError,
  UnexpectedError,
} from "./notoriousError.ts";
import { errorWireSchema } from "./errorSchemas.ts";
import { CAUSES_LEFT_OUT_BEFORE, type ErrorWire, type WireCause } from "./errorWire.ts";

/**
 * The fields an error read from the wire is made with.
 */
type Rebuilt = NotoriousErrorOptions & {
  readonly code: ErrorCode;
  readonly message: string;
};

/**
 * `code` when it is registered to the standard class `name`, undefined otherwise.
 */
function codeIn<Name extends StandardErrorName>(
  code: ErrorCode,
  name: Name,
): ErrorCodeOf<Name | StandardChildOf<Name>> | undefined {
  return isCodeOf(code, name) ? code : undefined;
}

/**
 * How each standard class is made again from what the wire carried.
 */
const REBUILD: {
  readonly [Name in StandardErrorName]: (given: Rebuilt) => NotoriousError;
} = {
  ArgumentError: (given) =>
    new ArgumentError({ ...given, code: codeIn(given.code, "ArgumentError") }),
  ArgumentOutOfRangeError: (given) =>
    new ArgumentOutOfRangeError({ ...given, code: codeIn(given.code, "ArgumentOutOfRangeError") }),
  InvalidOperationError: (given) =>
    new InvalidOperationError({ ...given, code: codeIn(given.code, "InvalidOperationError") }),
  DisposedError: (given) =>
    new DisposedError({ ...given, code: codeIn(given.code, "DisposedError") }),
  NotFoundError: (given) =>
    new NotFoundError({ ...given, code: codeIn(given.code, "NotFoundError") }),
  NotSupportedError: (given) =>
    new NotSupportedError({ ...given, code: codeIn(given.code, "NotSupportedError") }),
  NotImplementedError: (given) =>
    new NotImplementedError({ ...given, code: codeIn(given.code, "NotImplementedError") }),
  TimeoutError: (given) => new TimeoutError({ ...given, code: codeIn(given.code, "TimeoutError") }),
  CanceledError: (given) =>
    new CanceledError({ ...given, code: codeIn(given.code, "CanceledError") }),
  UnauthorizedError: (given) =>
    new UnauthorizedError({ ...given, code: codeIn(given.code, "UnauthorizedError") }),
  FormatError: (given) => new FormatError({ ...given, code: codeIn(given.code, "FormatError") }),
  IOError: (given) => new IOError({ ...given, code: codeIn(given.code, "IOError") }),
  ConflictError: (given) =>
    new ConflictError({ ...given, code: codeIn(given.code, "ConflictError") }),
  LimitExceededError: (given) =>
    new LimitExceededError({ ...given, code: codeIn(given.code, "LimitExceededError") }),
  UnexpectedError: (given) =>
    new UnexpectedError({ ...given, code: codeIn(given.code, "UnexpectedError") }),
};

/**
 * The error `code` stands for, made as its registered standard class.
 */
function makeError(
  code: ErrorCode,
  message: string,
  options: NotoriousErrorOptions,
): NotoriousError {
  return REBUILD[standardClassOf(code)]({ ...options, code, message });
}

/**
 * Reads an error another thread sent. One that reads through `errorWireSchema()` comes back as
 * the standard class its code is registered to (a `NotFoundError` for `item.not-found`), with
 * name, code, part, context and cause chain, its severity and recovery taken from the registry;
 * anything else is refused as `wire.unreadable` (a `FormatError`) from `part`, the thread it
 * came from, with the first problem in its message, so a forged error never passes as a real
 * one.
 */
export function fromWire(value: unknown, part: ErrorPart = "core"): NotoriousError {
  const read = check(errorWireSchema(), value, "error");
  if (!read.ok) {
    const { path, message } = read.problem;
    return new FormatError({
      code: "wire.unreadable",
      message: `an error did not read: ${path} ${message}`,
      part,
    });
  }
  const wire: ErrorWire = read.value;
  // The chain is rebuilt from its far end, so each link holds the one after it as its cause.
  let cause: unknown = undefined;
  for (const link of [...(wire.causes ?? [])].reverse()) cause = rebuiltLink(link, cause, part);
  // The class comes from the code's registered class, never from the name the sender claims.
  const error = makeError(wire.code, wire.message, {
    part: wire.part,
    ...(wire.context === undefined ? {} : { context: wire.context }),
    ...(wire.parameters === undefined ? {} : { parameters: wire.parameters }),
    ...(cause === undefined ? {} : { cause }),
  });
  error.name = wire.name;
  error.stack = wire.stack ?? "";
  if (wire.causesLeftOut !== undefined) CAUSES_LEFT_OUT_BEFORE.set(error, wire.causesLeftOut);
  return error;
}

/**
 * One link of a chain read from the wire, as an error again, of its code's registered class. A
 * link that was not a NotoriousError where it was thrown comes back as `unexpected`, keeping its
 * own name.
 */
function rebuiltLink(link: WireCause, cause: unknown, part: ErrorPart): NotoriousError {
  const error = makeError(link.code ?? "unexpected", link.message, {
    part: link.part ?? part,
    ...(link.context === undefined ? {} : { context: link.context }),
    ...(cause === undefined ? {} : { cause }),
  });
  error.name = link.name;
  error.stack = link.stack ?? "";
  return error;
}
