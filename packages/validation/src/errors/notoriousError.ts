/**
 * @module
 *
 * `NotoriousError`, the one base class of every error Notorious throws (ADR-0321,
 * docs/architecture/errors.md), and the standard set of its subclasses every package reuses
 * before writing its own, named after .NET's exceptions. Its fields drive the watchdog: the
 * registered `code`, the `part` that failed, the `severity` and the `recovery` the registry gives
 * the code, the catalog key of the words a person sees, a context of safe facts and the cause
 * chain.
 *
 * `NotoriousError` is abstract: every error is a standard class, or a domain class over one, and
 * each standard class reads the definitions of its codes from its own table (`errorCodes.ts`).
 * A place that raises one may name a more specific code registered to the same class
 * (`new FormatError({ code: "wire.unreadable" })`). This is the slim errors module every layer
 * carries (ADR-0326): nothing here runs as the module loads, it holds no schema, and a script
 * that makes one `FormatError` carries the base, that class and the format codes, and nothing
 * else. Crossing a thread is `toWire` (`errorWire.ts`) and `fromWire` (the heavy module,
 * `errorRead.ts`); the crash log's entry is `toLogEntry` (`errorLog.ts`).
 */
import {
  ARGUMENT_ERROR_CODES,
  ARGUMENT_OUT_OF_RANGE_ERROR_CODES,
  CANCELED_ERROR_CODES,
  CONFLICT_ERROR_CODES,
  DISPOSED_ERROR_CODES,
  ERROR_PARTS,
  type ErrorCode,
  type ErrorCodeOf,
  type ErrorDefinition,
  errorMessageKey,
  type ErrorPart,
  type ErrorRecovery,
  type ErrorSeverity,
  FORMAT_ERROR_CODES,
  INVALID_OPERATION_ERROR_CODES,
  IO_ERROR_CODES,
  isCodeIn,
  LIMIT_EXCEEDED_ERROR_CODES,
  NOT_FOUND_ERROR_CODES,
  NOT_IMPLEMENTED_ERROR_CODES,
  NOT_SUPPORTED_ERROR_CODES,
  RECOVERY_BY_PART,
  type StandardChildOf,
  type StandardErrorName,
  TIMEOUT_ERROR_CODES,
  UNAUTHORIZED_ERROR_CODES,
  UNEXPECTED_ERROR_CODES,
} from "./errorCodes.ts";
import {
  attempt,
  cleanText,
  describeThrown,
  type ErrorContext,
  type ErrorParameters,
  MAX_ERROR_MESSAGE,
  safeContext,
  safeParameters,
} from "./errorText.ts";

/**
 * What an error is made with besides its code and its message.
 */
export interface NotoriousErrorOptions {
  /**
   * What failed, when it is not the part the code declares (`unexpected` from a worker).
   */
  readonly part?: ErrorPart;
  /**
   * The error this one was raised for, kept as the start of the cause chain.
   */
  readonly cause?: unknown;
  /**
   * Safe facts about what failed: ids, counts, sizes and durations. A field that is not one is
   * left out.
   */
  readonly context?: Readonly<Record<string, unknown>>;
  /**
   * The names and counts the catalog's words for the code put in, each a text or a number; a
   * field that is neither is left out. They never reach the log.
   */
  readonly parameters?: Readonly<Record<string, unknown>>;
}

/**
 * The base class of every error Notorious throws. It is made only through a standard class,
 * which names the code and the code's definition from its own table; a domain class extends the
 * closest standard class and keeps its own name (`VaultRestarted`).
 */
export abstract class NotoriousError extends Error {
  /**
   * The registered code: what went wrong, by name.
   */
  readonly code: ErrorCode;
  /**
   * What failed.
   */
  readonly part: ErrorPart;
  /**
   * How bad it is, from the registry.
   */
  readonly severity: ErrorSeverity;
  /**
   * What the watchdog does about it, from the registry.
   */
  readonly recovery: ErrorRecovery;
  /**
   * Safe facts about what failed.
   */
  readonly context: ErrorContext;
  /**
   * The names and counts the person's words put in.
   */
  readonly parameters: ErrorParameters;

  constructor(
    code: ErrorCode,
    definition: SettledDefinition,
    message: string,
    options: NotoriousErrorOptions,
  ) {
    super(
      cleanText(typeof message === "string" ? message : "", MAX_ERROR_MESSAGE),
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "NotoriousError";
    this.code = code;
    this.part = definition.part;
    this.severity = definition.severity;
    this.recovery = definition.recovery;
    this.context = safeContext(options.context ?? {});
    this.parameters = safeParameters(options.parameters ?? {});
  }

  /**
   * The message catalog id of the words a person sees for this error (`errorMessageKey`).
   */
  get messageKey(): string {
    return errorMessageKey(this.code);
  }
}

/**
 * Anything thrown, as a NotoriousError: a NotoriousError as it is, and anything else as
 * `unexpected` (an `UnexpectedError`) from `part`, with what was thrown kept as its cause.
 */
export function toNotoriousError(thrown: unknown, part: ErrorPart = "process"): NotoriousError {
  const typed = attempt(() => thrown instanceof NotoriousError ? thrown : null, null);
  if (typed !== null) return typed;
  const described = describeThrown(thrown);
  const message = described.message === "" ? `${described.name} was thrown` : described.message;
  return new UnexpectedError({ message, part, cause: thrown });
}

/**
 * True for a NotoriousError, and when `code` is given, one with that code: how a `catch` that
 * handles one kind of error tells it apart, on any thread. The error is narrowed to that code, so
 * a catch that expects one code rethrows the rest:
 * `if (!isNotoriousError(error, "item.not-found")) throw error;`.
 */
export function isNotoriousError<Code extends ErrorCode>(
  value: unknown,
  code?: Code,
): value is NotoriousError & { readonly code: Code } {
  const typed = attempt(() => value instanceof NotoriousError ? value : null, null);
  return typed !== null && (code === undefined || typed.code === code);
}

/**
 * What a standard error is made with: everything a `NotoriousError` takes, and the code and the
 * message, each optional. The code is one registered to the class (or to a standard class that
 * extends it); one that is not, which only code written in JavaScript could pass, gives the
 * class's default code instead.
 */
export interface StandardErrorOptions<Name extends StandardErrorName>
  extends NotoriousErrorOptions {
  /**
   * The code, when the place has a more specific one than the class's default.
   */
  readonly code?: ErrorCodeOf<Name | StandardChildOf<Name>> | undefined;
  /**
   * Plain English for the log, when the class's default says too little.
   */
  readonly message?: string;
}

/**
 * The options of any standard class, with any registered code.
 */
type AnyStandardOptions = NotoriousErrorOptions & {
  readonly code?: ErrorCode | undefined;
  readonly message?: string;
};

/**
 * What an error is made with once its part is known: the part, and the severity and recovery its
 * code declares, with no recovery left to the part.
 */
export interface SettledDefinition {
  readonly part: ErrorPart;
  readonly severity: ErrorSeverity;
  readonly recovery: ErrorRecovery;
}

/**
 * A table of codes none of which takes its recovery from its part: every table but the one of
 * `UnexpectedError`. It names its own codes, so reading one of them is never undefined.
 */
type SettledTable<Table> = {
  readonly [Code in keyof Table]: Omit<SettledDefinition, "part"> & ErrorDefinition;
};

/**
 * What the base class is made with: the code, its settled definition, the message and the
 * options.
 */
type StandardArguments = [ErrorCode, SettledDefinition, string, NotoriousErrorOptions];

/**
 * `given` when it is a part, and `fallback`, the code's own part, otherwise: only code written
 * in JavaScript could pass a part the types refuse.
 */
function partOr(given: ErrorPart | undefined, fallback: ErrorPart): ErrorPart {
  return ERROR_PARTS.find((name) => name === given) ?? fallback;
}

/**
 * The given message, or the class's default `message` when none is given as text.
 */
function messageOr(options: AnyStandardOptions, message: string): string {
  return typeof options.message === "string" ? options.message : message;
}

/**
 * The arguments `NotoriousError` is made with for a standard class: the given code when the
 * class's `table` holds it, and the class's default code `fallback` otherwise, with the given part
 * or the code's own and the given message or `message`.
 */
function standardArguments<const Table extends SettledTable<Table>>(
  options: AnyStandardOptions,
  table: Table,
  fallback: keyof Table & ErrorCode,
  message: string,
): StandardArguments {
  const code = isCodeIn(options.code, table) ? options.code : fallback;
  const definition = table[code];
  const part = partOr(options.part, definition.part);
  return [
    code,
    { part, severity: definition.severity, recovery: definition.recovery },
    messageOr(
      options,
      message,
    ),
    options,
  ];
}

/**
 * A value given is not valid: a wrong kind, shape or text. `argument` in its context names the
 * value (.NET's ArgumentException).
 */
export class ArgumentError extends NotoriousError {
  constructor(options: StandardErrorOptions<"ArgumentError"> = {}) {
    super(...standardArguments(
      options,
      { ...ARGUMENT_ERROR_CODES, ...ARGUMENT_OUT_OF_RANGE_ERROR_CODES },
      "argument.invalid",
      "A value given is not valid.",
    ));
    this.name = "ArgumentError";
  }
}

/**
 * A number or a size given is outside its limits. `limit` in its context says the limit
 * (.NET's ArgumentOutOfRangeException).
 */
export class ArgumentOutOfRangeError extends ArgumentError {
  constructor(options: StandardErrorOptions<"ArgumentOutOfRangeError"> = {}) {
    super({
      ...options,
      code: isCodeIn(options.code, ARGUMENT_OUT_OF_RANGE_ERROR_CODES)
        ? options.code
        : "argument.out-of-range",
      message: typeof options.message === "string"
        ? options.message
        : "A value given is outside its limits.",
    });
    this.name = "ArgumentOutOfRangeError";
  }
}

/**
 * Not allowed in the current state: a vault closed, a lock held, a board not open
 * (.NET's InvalidOperationException).
 */
export class InvalidOperationError extends NotoriousError {
  constructor(options: StandardErrorOptions<"InvalidOperationError"> = {}) {
    super(...standardArguments(
      options,
      { ...INVALID_OPERATION_ERROR_CODES, ...DISPOSED_ERROR_CODES },
      "operation.invalid",
      "That is not allowed in the current state.",
    ));
    this.name = "InvalidOperationError";
  }
}

/**
 * Something used after it was closed or disposed (.NET's ObjectDisposedException).
 */
export class DisposedError extends InvalidOperationError {
  constructor(options: StandardErrorOptions<"DisposedError"> = {}) {
    super({
      ...options,
      code: isCodeIn(options.code, DISPOSED_ERROR_CODES) ? options.code : "operation.disposed",
      message: typeof options.message === "string"
        ? options.message
        : "It was used after it was closed.",
    });
    this.name = "DisposedError";
  }
}

/**
 * A block, board, vault, file or key that is not there. `what` in its context says which kind
 * (.NET's KeyNotFoundException and FileNotFoundException).
 */
export class NotFoundError extends NotoriousError {
  constructor(options: StandardErrorOptions<"NotFoundError"> = {}) {
    super(...standardArguments(
      options,
      NOT_FOUND_ERROR_CODES,
      "item.not-found",
      "What was asked for is not there.",
    ));
    this.name = "NotFoundError";
  }
}

/**
 * A format, a version or a platform that is not handled (.NET's NotSupportedException).
 */
export class NotSupportedError extends NotoriousError {
  constructor(options: StandardErrorOptions<"NotSupportedError"> = {}) {
    super(...standardArguments(
      options,
      NOT_SUPPORTED_ERROR_CODES,
      "operation.not-supported",
      "That is not supported.",
    ));
    this.name = "NotSupportedError";
  }
}

/**
 * A planned path that is not built yet (.NET's NotImplementedException).
 */
export class NotImplementedError extends NotoriousError {
  constructor(options: StandardErrorOptions<"NotImplementedError"> = {}) {
    super(...standardArguments(
      options,
      NOT_IMPLEMENTED_ERROR_CODES,
      "operation.not-implemented",
      "That is not built yet.",
    ));
    this.name = "NotImplementedError";
  }
}

/**
 * A deadline passed (.NET's TimeoutException).
 */
export class TimeoutError extends NotoriousError {
  constructor(options: StandardErrorOptions<"TimeoutError"> = {}) {
    super(...standardArguments(
      options,
      TIMEOUT_ERROR_CODES,
      "operation.timed-out",
      "It did not finish in time.",
    ));
    this.name = "TimeoutError";
  }
}

/**
 * Canceled on purpose, by the person, an agent or the app (.NET's OperationCanceledException).
 */
export class CanceledError extends NotoriousError {
  constructor(options: StandardErrorOptions<"CanceledError"> = {}) {
    super(...standardArguments(
      options,
      CANCELED_ERROR_CODES,
      "operation.canceled",
      "It was canceled.",
    ));
    this.name = "CanceledError";
  }
}

/**
 * Outside an agent's scope or a fence (.NET's UnauthorizedAccessException).
 */
export class UnauthorizedError extends NotoriousError {
  constructor(options: StandardErrorOptions<"UnauthorizedError"> = {}) {
    super(...standardArguments(
      options,
      UNAUTHORIZED_ERROR_CODES,
      "access.denied",
      "That is outside what is allowed.",
    ));
    this.name = "UnauthorizedError";
  }
}

/**
 * Text or bytes that do not parse: a chunk, a manifest, an error from another thread
 * (.NET's FormatException).
 */
export class FormatError extends NotoriousError {
  constructor(options: StandardErrorOptions<"FormatError"> = {}) {
    super(...standardArguments(
      options,
      FORMAT_ERROR_CODES,
      "data.malformed",
      "It did not read in the expected format.",
    ));
    this.name = "FormatError";
  }
}

/**
 * The disk, a file or a channel to another thread failed: a full disk, a locked file, a worker
 * that stopped (.NET's IOException).
 */
export class IOError extends NotoriousError {
  constructor(options: StandardErrorOptions<"IOError"> = {}) {
    super(...standardArguments(
      options,
      IO_ERROR_CODES,
      "io.failed",
      "The disk or a file failed.",
    ));
    this.name = "IOError";
  }
}

/**
 * Another writer changed it first.
 */
export class ConflictError extends NotoriousError {
  constructor(options: StandardErrorOptions<"ConflictError"> = {}) {
    super(...standardArguments(
      options,
      CONFLICT_ERROR_CODES,
      "write.conflict",
      "Another writer changed it first.",
    ));
    this.name = "ConflictError";
  }
}

/**
 * A budget or a quota reached: too many, too large, too often.
 */
export class LimitExceededError extends NotoriousError {
  constructor(options: StandardErrorOptions<"LimitExceededError"> = {}) {
    super(...standardArguments(
      options,
      LIMIT_EXCEEDED_ERROR_CODES,
      "limit.exceeded",
      "A limit or a quota was reached.",
    ));
    this.name = "LimitExceededError";
  }
}

/**
 * Something failed that nothing expected: anything thrown that was not a NotoriousError, wrapped
 * where it was caught with what was thrown as its cause, and the failures the watchdogs recover
 * from (a region that threw, a core that crashed). The recovery of `unexpected` is the recovery of
 * the part it came from.
 */
export class UnexpectedError extends NotoriousError {
  constructor(options: StandardErrorOptions<"UnexpectedError"> = {}) {
    super(...unexpectedArguments(options));
    this.name = "UnexpectedError";
  }

  /**
   * Anything thrown, as a NotoriousError: a NotoriousError unchanged, and anything else wrapped
   * as an UnexpectedError from `part`, with what was thrown as its cause.
   */
  static from(thrown: unknown, part: ErrorPart = "process"): NotoriousError {
    return toNotoriousError(thrown, part);
  }
}

/**
 * The arguments `NotoriousError` is made with for an `UnexpectedError`: as for any standard class,
 * with the recovery of `unexpected` taken from the part it came from (`RECOVERY_BY_PART`).
 */
function unexpectedArguments(options: StandardErrorOptions<"UnexpectedError">): StandardArguments {
  const code = isCodeIn(options.code, UNEXPECTED_ERROR_CODES) ? options.code : "unexpected";
  const definition: ErrorDefinition = UNEXPECTED_ERROR_CODES[code];
  const part = partOr(options.part, definition.part);
  const recovery = definition.recovery === "by-part" ? RECOVERY_BY_PART[part] : definition.recovery;
  return [
    code,
    { part, severity: definition.severity, recovery },
    messageOr(
      options,
      "Something unexpected was thrown.",
    ),
    options,
  ];
}
