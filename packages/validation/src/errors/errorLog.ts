/**
 * @module
 *
 * The log (ADR-0321): an error as the crash log keeps it (`toLogEntry`), with the home folder
 * shortened to `~` and the parameters of the person's words left out, and `logError`, which
 * writes it as one line of JSON to the route the host sets. Lines logged before a route is set,
 * or while it fails, are kept for the next route. `logFailure` and `loggedFallback` are how a
 * catch with a fallback hands what it caught to the log. Part of the heavy errors module
 * (`@notorious/validation/errorReports`, ADR-0326), which the core, the workers and the host carry
 * and the page does not.
 */
import type { ErrorCode, ErrorPart, ErrorRecovery, ErrorSeverity } from "./errorCodes.ts";
import {
  attempt,
  cleanText,
  type ErrorContext,
  MAX_ERROR_MESSAGE,
  MAX_ERROR_STACK,
  shortenHome,
} from "./errorText.ts";
import { type NotoriousError, toNotoriousError } from "./notoriousError.ts";
import { causeLinks, nameOf } from "./errorWire.ts";
import { type ExpectedError, isExpected } from "./errorHandling.ts";

/**
 * One link of a cause chain in the crash log.
 */
export interface LoggedCause {
  readonly name: string;
  readonly message: string;
  readonly code?: ErrorCode;
  readonly part?: ErrorPart;
  readonly context?: ErrorContext;
  readonly stack?: string;
}

/**
 * An error as the crash log keeps it (#1272): every field the watchdog read, the message and
 * stack with the home folder as `~`, and the cause chain. The parameters of the person's words
 * are left out, since a name in them can come from a vault.
 */
export interface ErrorLogEntry {
  readonly code: ErrorCode;
  readonly part: ErrorPart;
  readonly severity: ErrorSeverity;
  readonly recovery: ErrorRecovery;
  readonly name: string;
  readonly message: string;
  readonly context: ErrorContext;
  readonly stack?: string;
  readonly causes: readonly LoggedCause[];
  /**
   * How many links past the first `MAX_ERROR_CAUSES` the chain held.
   */
  readonly causesLeftOut: number;
}

/**
 * `context` with each text shortened by `short`.
 */
function shortContext(context: ErrorContext, short: (value: string) => string): ErrorContext {
  const out: Record<string, string | number | boolean> = {};
  for (const [name, value] of Object.entries(context)) {
    out[name] = typeof value === "string" ? short(value) : value;
  }
  return out;
}

/**
 * `error` as the crash log keeps it, with `home` and any other home folder written `~`.
 */
export function toLogEntry(error: NotoriousError, home?: string): ErrorLogEntry {
  const short = (value: string) => shortenHome(value, home);
  const { links, leftOut } = causeLinks(error);
  // Every text that could hold a path is shortened: context, message, stack and each link.
  const context = shortContext(error.context, short);
  const stack = typeof error.stack === "string" ? cleanText(error.stack, MAX_ERROR_STACK) : "";
  return {
    code: error.code,
    part: error.part,
    severity: error.severity,
    recovery: error.recovery,
    name: nameOf(error.name),
    message: short(cleanText(error.message, MAX_ERROR_MESSAGE)),
    context,
    ...(stack === "" ? {} : { stack: short(stack) }),
    causes: links.map((link) => ({
      name: link.name,
      message: short(link.message),
      ...(link.code === undefined ? {} : { code: link.code }),
      ...(link.part === undefined ? {} : { part: link.part }),
      ...(link.context === undefined ? {} : { context: shortContext(link.context, short) }),
      ...(link.stack === undefined ? {} : { stack: short(link.stack) }),
    })),
    causesLeftOut: leftOut,
  };
}

/**
 * Where a log line goes, and the home folder it shortens to `~`.
 */
interface ErrorLogRoute {
  readonly write: (line: string) => void;
  readonly home?: string;
}

/**
 * The most lines kept while no route is set, the newest kept when there are more.
 */
export const MAX_UNROUTED_LINES = 64;

/**
 * The lines logged before a route was set, or when a route failed, for the next route to take.
 */
const unrouted: string[] = [];

/**
 * Writes one line to the process's standard error, where the runtime has one (Deno's main
 * thread and workers; a page has none), and does nothing elsewhere. A standard error that is
 * closed or broken leaves the line in the kept lines only: it has nowhere else to go.
 */
export function writeToStandardError(line: string): void {
  if (!("Deno" in globalThis)) return;
  attempt(() => Deno.stderr.writeSync(new TextEncoder().encode(`${line}\n`)), 0);
}

/**
 * The way out of a line no route took: standard error, and the lines kept for the next route.
 */
function writeUnrouted(line: string): void {
  unrouted.push(line);
  if (unrouted.length > MAX_UNROUTED_LINES) {
    unrouted.splice(0, unrouted.length - MAX_UNROUTED_LINES);
  }
  writeToStandardError(line);
}

/**
 * Where `logError` writes: standard error and the kept lines, until the host routes it to the
 * crash log (#1272).
 */
let route: ErrorLogRoute = { write: writeUnrouted };

/**
 * Sends every logged error's line to `write`, with `home` written `~`, starting with the lines
 * kept while no route took them; answers the function that puts the previous route back. The
 * host calls it once, for the crash log; a test calls it to read what was logged.
 */
export function routeErrorLog(write: (line: string) => void, home?: string): () => void {
  const previous = route;
  route = home === undefined ? { write } : { write, home };
  for (const line of unrouted.splice(0)) writeLine(line);
  return () => {
    route = previous;
  };
}

/**
 * Writes `line` to the route. A route that throws does not lose the line: it, and why the route
 * failed, take the way out of a line no route took.
 */
function writeLine(line: string): void {
  try {
    route.write(line);
  } catch (unwritable) {
    // The crash log could not take the line: it is kept, and so is why.
    writeUnrouted(line);
    const why = toNotoriousError(unwritable, "process");
    writeUnrouted(JSON.stringify({ error: toLogEntry(why, route.home) }));
  }
}

/**
 * Writes `error`'s log entry as one line of JSON.
 */
export function logError(error: NotoriousError): void {
  writeLine(JSON.stringify({ error: toLogEntry(error, route.home) }));
}

/**
 * Logs `thrown` unless it is a refusal, and answers it as a NotoriousError: a NotoriousError as
 * it is, anything else wrapped as an UnexpectedError from `part` with it as the cause. A catch
 * with a fallback hands what it caught here, so a failure it recovers from is never dropped.
 */
export function logFailure(thrown: unknown, part: ErrorPart = "process"): NotoriousError {
  const typed = toNotoriousError(thrown, part);
  if (typed.severity !== "refusal") logError(typed);
  return typed;
}

/**
 * Answers `fallback` after logging `thrown` as `logFailure` does, unless it is one of `expected`,
 * the failure the caller had the answer ready for, which is passed over: the handler of a call
 * whose failure has an answer, `.catch((error) => loggedFallback(error, null, "core"))`, or with
 * a file that may not be there,
 * `.catch((error) => loggedFallback(error, null, "core", Deno.errors.NotFound))`.
 */
export function loggedFallback<Value>(
  thrown: unknown,
  fallback: Value,
  part: ErrorPart = "process",
  ...expected: readonly ExpectedError[]
): Value {
  if (!isExpected(thrown, expected)) logFailure(thrown, part);
  return fallback;
}
