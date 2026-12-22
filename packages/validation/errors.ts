/**
 * @module
 *
 * Good errors for every package (ADR-0321, ADR-0326, docs/architecture/errors.md): the slim
 * errors module every layer may import, the page's first script included. It holds
 * `NotoriousError`, the abstract base class every error Notorious throws extends, the standard set
 * of its subclasses named after .NET's exceptions (`ArgumentError`, `NotFoundError`,
 * `UnexpectedError` and the rest), the registry of codes as plain constant tables, one for each
 * class, the wire form an error is sent as (`toWire`), and the helpers a catch names the failure
 * it expects with (`ignoreExpected`). It holds no schema and runs nothing as it loads, so a script
 * pays only for the classes it makes: one `new FormatError()` brings the base, that class and its
 * codes. Reading an error back from another thread, the crash log's entry, logging and capture
 * are the heavy module, `@notorious/validation/errorReports`, which only the core, the workers
 * and the host import.
 */
export {
  ARGUMENT_ERROR_CODES,
  ARGUMENT_OUT_OF_RANGE_ERROR_CODES,
  CANCELED_ERROR_CODES,
  CONFLICT_ERROR_CODES,
  DISPOSED_ERROR_CODES,
  ERROR_CODE_TABLES,
  ERROR_PARTS,
  ERROR_RECOVERIES,
  ERROR_SEVERITIES,
  type ErrorCode,
  errorCodeNames,
  type ErrorCodeOf,
  type ErrorCodeTable,
  type ErrorDefinition,
  errorDefinition,
  errorMessageKey,
  type ErrorPart,
  type ErrorRecovery,
  type ErrorSeverity,
  FORMAT_ERROR_CODES,
  INVALID_OPERATION_ERROR_CODES,
  IO_ERROR_CODES,
  isCodeIn,
  isCodeOf,
  isErrorCode,
  LIMIT_EXCEEDED_ERROR_CODES,
  NOT_FOUND_ERROR_CODES,
  NOT_IMPLEMENTED_ERROR_CODES,
  NOT_SUPPORTED_ERROR_CODES,
  RECOVERY_BY_PART,
  recoveryOf,
  STANDARD_ERRORS,
  type StandardChildOf,
  standardClassOf,
  type StandardErrorName,
  TIMEOUT_ERROR_CODES,
  UNAUTHORIZED_ERROR_CODES,
  UNEXPECTED_ERROR_CODES,
} from "./src/errors/errorCodes.ts";
export {
  cleanText,
  CONTEXT_NAME,
  CONTEXT_TEXT,
  type ErrorContext,
  type ErrorParameters,
  MAX_CONTEXT_TEXT,
  MAX_ERROR_FIELDS,
  MAX_ERROR_MESSAGE,
  MAX_ERROR_STACK,
  MAX_PARAMETER_TEXT,
  shortenHome,
} from "./src/errors/errorText.ts";
export {
  type ErrorWire,
  MAX_CAUSES_WALKED,
  MAX_ERROR_CAUSES,
  toWire,
  type WireCause,
} from "./src/errors/errorWire.ts";
export {
  ArgumentError,
  ArgumentOutOfRangeError,
  CanceledError,
  ConflictError,
  DisposedError,
  FormatError,
  InvalidOperationError,
  IOError,
  isNotoriousError,
  LimitExceededError,
  NotFoundError,
  NotImplementedError,
  NotoriousError,
  type NotoriousErrorOptions,
  NotSupportedError,
  type StandardErrorOptions,
  TimeoutError,
  toNotoriousError,
  UnauthorizedError,
  UnexpectedError,
} from "./src/errors/notoriousError.ts";
export {
  type ExpectedError,
  fallbackWhenExpected,
  ignoreExpected,
  isExpected,
} from "./src/errors/errorHandling.ts";
