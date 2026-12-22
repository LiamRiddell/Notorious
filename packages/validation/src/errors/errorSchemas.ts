/**
 * @module
 *
 * The schemas an error is read back through when it comes from outside the thread that made it
 * (ADR-0321): its context, the parameters of its words, its wire form and its crash log entry.
 * A value that does not read is refused, never trusted. They are part of the heavy errors module
 * (`@notorious/validation/errorReports`, ADR-0326), which only the core, the workers and the host
 * carry: the page makes errors, it never reads one back. Each schema is built the first time it is
 * needed, so loading this module runs nothing.
 */
import { boolean, literal, number, oneOf, text } from "../values.ts";
import { dictionary, list, object, optional, union } from "../shapes.ts";
import type { Infer } from "../schema.ts";
import { ERROR_PARTS, ERROR_RECOVERIES, ERROR_SEVERITIES, errorCodeNames } from "./errorCodes.ts";
import {
  CONTEXT_NAME,
  CONTEXT_TEXT,
  ERROR_NAME,
  MAX_CONTEXT_TEXT,
  MAX_ERROR_FIELDS,
  MAX_ERROR_MESSAGE,
  MAX_ERROR_STACK,
  MAX_PARAMETER_TEXT,
} from "./errorText.ts";
import { MAX_CAUSES_WALKED, MAX_ERROR_CAUSES } from "./errorWire.ts";

/**
 * Builds an error's context schema: the safe facts about what failed, by name, each a whole or
 * fractional number, true or false, or a short safe text. It states the limits `safeContext`
 * keeps to when an error is made.
 */
function buildContextSchema() {
  const value = union([
    number({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
    boolean(),
    text({ max: MAX_CONTEXT_TEXT, pattern: CONTEXT_TEXT }),
  ]);
  return dictionary(value, { max: MAX_ERROR_FIELDS, names: CONTEXT_NAME });
}

/**
 * Builds the schema of the parameters of the words a person sees: a name or a count to put into
 * the catalog's message. They never reach the crash log, since a name can come from a vault.
 */
function buildParametersSchema() {
  const value = union([
    number({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
    text({ max: MAX_PARAMETER_TEXT }),
  ]);
  return dictionary(value, { max: MAX_ERROR_FIELDS, names: CONTEXT_NAME });
}

/**
 * The context and parameter schemas, built the first time an error is read.
 */
let fieldSchemas: {
  readonly context: ReturnType<typeof buildContextSchema>;
  readonly parameters: ReturnType<typeof buildParametersSchema>;
} | null = null;

/**
 * The schema an error's context is read through.
 */
export function errorContextSchema(): ReturnType<typeof buildContextSchema> {
  fieldSchemas ??= { context: buildContextSchema(), parameters: buildParametersSchema() };
  return fieldSchemas.context;
}

/**
 * The schema the parameters of an error's words are read through.
 */
export function errorParametersSchema(): ReturnType<typeof buildParametersSchema> {
  fieldSchemas ??= { context: buildContextSchema(), parameters: buildParametersSchema() };
  return fieldSchemas.parameters;
}

/**
 * Builds the schema of one link of a cause chain: a NotoriousError's code and part when it was
 * one, and the name, message and stack of any error.
 */
function buildCauseSchema() {
  return object({
    name: text({ min: 1, max: 64, pattern: ERROR_NAME }),
    message: text({ max: MAX_ERROR_MESSAGE }),
    code: optional(oneOf(errorCodeNames())),
    part: optional(oneOf(ERROR_PARTS)),
    context: optional(errorContextSchema()),
    stack: optional(text({ max: MAX_ERROR_STACK })),
  });
}

/**
 * Builds the schema of an error as it crosses a thread. Its severity and recovery are not sent:
 * the receiver takes them from the registry by the code, so a thread cannot claim a recovery its
 * code does not have.
 */
function buildWireSchema(cause: ReturnType<typeof buildCauseSchema>) {
  return object({
    kind: literal("notorious.error"),
    name: text({ min: 1, max: 64, pattern: ERROR_NAME }),
    code: oneOf(errorCodeNames()),
    part: oneOf(ERROR_PARTS),
    message: text({ max: MAX_ERROR_MESSAGE }),
    parameters: optional(errorParametersSchema()),
    context: optional(errorContextSchema()),
    stack: optional(text({ max: MAX_ERROR_STACK })),
    causes: optional(list(cause, { max: MAX_ERROR_CAUSES })),
    causesLeftOut: optional(number({ min: 0, max: MAX_CAUSES_WALKED, whole: true })),
  });
}

/**
 * An error as it crosses a thread, as read back.
 */
export type ErrorWireRead = Infer<ReturnType<typeof buildWireSchema>>;

/**
 * The wire schema, built the first time an error crosses a thread.
 */
let wire: ReturnType<typeof buildWireSchema> | null = null;

/**
 * The schema an error from another thread is read through.
 */
export function errorWireSchema(): ReturnType<typeof buildWireSchema> {
  wire ??= buildWireSchema(buildCauseSchema());
  return wire;
}

/**
 * Builds the schema of an error as the crash log keeps it (`toLogEntry`, #1272): the fields the
 * watchdog read, the message and stack, and the cause chain. Severity and recovery are read for
 * what they say, since the log is this computer's own record; the code still has to be a
 * registered one.
 */
function buildLogEntrySchema(cause: ReturnType<typeof buildCauseSchema>) {
  return object({
    code: oneOf(errorCodeNames()),
    part: oneOf(ERROR_PARTS),
    severity: oneOf(ERROR_SEVERITIES),
    recovery: oneOf(ERROR_RECOVERIES),
    name: text({ min: 1, max: 64, pattern: ERROR_NAME }),
    message: text({ max: MAX_ERROR_MESSAGE }),
    context: errorContextSchema(),
    stack: optional(text({ max: MAX_ERROR_STACK })),
    causes: list(cause, { max: MAX_ERROR_CAUSES }),
    causesLeftOut: number({ min: 0, max: MAX_CAUSES_WALKED, whole: true }),
  });
}

/**
 * An error as the crash log keeps it, as read back.
 */
export type ErrorLogRead = Infer<ReturnType<typeof buildLogEntrySchema>>;

/**
 * The log entry schema, built the first time an entry is read.
 */
let logEntry: ReturnType<typeof buildLogEntrySchema> | null = null;

/**
 * The schema a crash log entry's error is read back through.
 */
export function errorLogEntrySchema(): ReturnType<typeof buildLogEntrySchema> {
  logEntry ??= buildLogEntrySchema(buildCauseSchema());
  return logEntry;
}
