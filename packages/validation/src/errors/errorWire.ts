/**
 * @module
 *
 * The wire form of an error (ADR-0321): what an error is when it crosses from a worker to the
 * core, or from the core to its host. Structured clone keeps neither an error's class nor its
 * own fields, so an error is sent as this plain object (`toWire`) and read back on arrival through
 * the schema of `errorSchemas.ts` (`fromWire` in `errorRead.ts`); a value that does not read is
 * refused, never trusted. The cause chain is sent flat, the nearest cause first, at most
 * `MAX_ERROR_CAUSES` links, with a count of the links left out.
 *
 * Writing the wire form needs no schema, so it is part of the slim errors module (ADR-0326);
 * reading it back is the heavy module's.
 */
import type { ErrorCode, ErrorPart } from "./errorCodes.ts";
import {
  attempt,
  cleanText,
  describeThrown,
  ERROR_NAME,
  type ErrorContext,
  type ErrorParameters,
  MAX_ERROR_MESSAGE,
  MAX_ERROR_STACK,
} from "./errorText.ts";
import { NotoriousError } from "./notoriousError.ts";

/**
 * The most links of a cause chain an error carries on the wire and into the log.
 */
export const MAX_ERROR_CAUSES = 16;

/**
 * The most links of a cause chain that are walked to count the ones left out. A chain longer
 * than this, or one that loops, stops being counted here.
 */
export const MAX_CAUSES_WALKED = 10_000;

/**
 * One link of a cause chain, as sent: a NotoriousError's code and part when it was one, and the
 * name, message and stack of any error.
 */
export interface WireCause {
  readonly name: string;
  readonly message: string;
  readonly code?: ErrorCode | undefined;
  readonly part?: ErrorPart | undefined;
  readonly context?: ErrorContext | undefined;
  readonly stack?: string | undefined;
}

/**
 * An error as it crosses a thread. Its severity and recovery are not sent: the receiver takes
 * them from the registry by the code, so a thread cannot claim a recovery its code does not have.
 */
export interface ErrorWire {
  readonly kind: "notorious.error";
  readonly name: string;
  readonly code: ErrorCode;
  readonly part: ErrorPart;
  readonly message: string;
  readonly parameters?: ErrorParameters | undefined;
  readonly context?: ErrorContext | undefined;
  readonly stack?: string | undefined;
  readonly causes?: readonly WireCause[] | undefined;
  readonly causesLeftOut?: number | undefined;
}

/**
 * The links an error read from the wire had left out before it arrived, by error. `fromWire`
 * writes it, and the chain of an error that arrived counts them again when it is sent on.
 */
export const CAUSES_LEFT_OUT_BEFORE = new WeakMap<NotoriousError, number>();

/**
 * `error` as a plain object that crosses a thread and reads back with `fromWire`.
 */
export function toWire(error: NotoriousError): ErrorWire {
  const { links, leftOut } = causeLinks(error);
  const stack = typeof error.stack === "string" ? cleanText(error.stack, MAX_ERROR_STACK) : "";
  return {
    kind: "notorious.error",
    name: nameOf(error.name),
    code: error.code,
    part: error.part,
    message: cleanText(error.message, MAX_ERROR_MESSAGE),
    ...(Object.keys(error.parameters).length > 0 ? { parameters: { ...error.parameters } } : {}),
    ...(Object.keys(error.context).length > 0 ? { context: { ...error.context } } : {}),
    ...(stack === "" ? {} : { stack }),
    ...(links.length > 0 ? { causes: links } : {}),
    ...(leftOut > 0 ? { causesLeftOut: leftOut } : {}),
  };
}

/**
 * The name an error is sent and logged by: its own when it is a class name, `Error` otherwise.
 */
export function nameOf(name: unknown): string {
  return typeof name === "string" && ERROR_NAME.test(name) ? name : "Error";
}

/**
 * The cause chain of `error`, the nearest first: at most `MAX_ERROR_CAUSES` links, and how many
 * more it held. The walk stops at a link it has seen (a chain that loops) and after
 * `MAX_CAUSES_WALKED` links, so neither a cycle nor a chain a million deep can hang it, and it
 * never recurses, so no depth can overflow the stack.
 */
export function causeLinks(error: NotoriousError): { links: WireCause[]; leftOut: number } {
  const links: WireCause[] = [];
  const seen = new Set<unknown>([error]);
  let leftOut = 0;
  let walked = 0;
  let next = describeThrown(error);
  while ("cause" in next && walked < MAX_CAUSES_WALKED) {
    const value = next.cause;
    if (seen.has(value)) break;
    seen.add(value);
    walked += 1;
    next = describeThrown(value);
    if (links.length < MAX_ERROR_CAUSES) links.push(linkOf(value, next));
    else leftOut += 1;
  }
  // The links a chain from another thread had already left out before it arrived still count.
  let before = 0;
  for (const value of seen) {
    const typed = attempt(() => value instanceof NotoriousError ? value : null, null);
    if (typed !== null) before += CAUSES_LEFT_OUT_BEFORE.get(typed) ?? 0;
  }
  return { links, leftOut: Math.min(MAX_CAUSES_WALKED, leftOut + before) };
}

/**
 * One link of a chain: the code, part and context of a NotoriousError, and the name, message
 * and stack of any error.
 */
function linkOf(value: unknown, described: ReturnType<typeof describeThrown>): WireCause {
  const typed = attempt(() => value instanceof NotoriousError ? value : null, null);
  return {
    name: described.name,
    message: described.message,
    ...(typed === null ? {} : { code: typed.code, part: typed.part }),
    ...(typed === null || Object.keys(typed.context).length === 0
      ? {}
      : { context: { ...typed.context } }),
    ...(described.stack === undefined ? {} : { stack: described.stack }),
  };
}
