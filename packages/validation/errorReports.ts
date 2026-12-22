/**
 * @module
 *
 * The heavy errors module (ADR-0326, docs/architecture/errors.md): what only the core, the
 * workers and the host do with an error. `fromWire` reads an error another thread sent through
 * its schema and rebuilds it as its code's class, never trusting the sender's severity, recovery
 * or class; the schemas of an error's context, its wire form and its crash log entry; the crash
 * log's entry (`toLogEntry`) with the home folder shortened to `~`; `logError` and the route the
 * host sets for it; `logFailure` and `loggedFallback`, how a catch with a fallback hands what it
 * caught to the log; and `captureErrors`, which turns anything thrown at a scope's top level into
 * a NotoriousError, logs it and reports it. The page imports none of it: it makes errors with the
 * slim module, `@notorious/validation/errors`, and its host reads them back.
 */
export {
  errorContextSchema,
  errorLogEntrySchema,
  type ErrorLogRead,
  errorParametersSchema,
  type ErrorWireRead,
  errorWireSchema,
} from "./src/errors/errorSchemas.ts";
export { fromWire } from "./src/errors/errorRead.ts";
export {
  type ErrorLogEntry,
  logError,
  logFailure,
  type LoggedCause,
  loggedFallback,
  MAX_UNROUTED_LINES,
  routeErrorLog,
  toLogEntry,
  writeToStandardError,
} from "./src/errors/errorLog.ts";
export {
  captureErrors,
  type CaptureOptions,
  captureThrown,
  type ErrorScope,
} from "./src/errors/errorCapture.ts";
