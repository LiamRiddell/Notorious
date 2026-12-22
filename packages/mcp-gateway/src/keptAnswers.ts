/**
 * @module
 * What a gateway keeps of an answer it may have to give again (security review F2). A retry by
 * request id or by `runKey` is given the first answer, but a run's answer can be 200 KB (its output
 * twice and its return value) and a key can make thousands of runs a minute, so keeping each whole
 * let one key fill the core's memory. A kept answer is cut to a small budget instead: every string
 * is shortened, every list and object is cut to its first entries, and what is left out is said
 * in the answer itself, so a retry knows it is shorter than the first.
 */
import { cutText } from "@notorious/mcp-code-mode";
import type { Response } from "./jsonRpc.ts";
import type { ToolResult } from "./tools.ts";

/**
 * The most characters of text a kept answer holds in all.
 */
export const KEPT_ANSWER_BUDGET = 8_000;

/**
 * The longest one string in a kept answer may be.
 */
export const KEPT_STRING = 2_000;

/**
 * The most entries of one list or object a kept answer holds.
 */
export const KEPT_ENTRIES = 50;

/**
 * How deep a kept answer goes before the rest is left out.
 */
const KEPT_DEPTH = 5;

/**
 * What is said in place of what was cut.
 */
export const LEFT_OUT = "(left out of the kept answer)";

/**
 * The text budget one cut spends from.
 */
interface Budget {
  left: number;
}

/**
 * Whether `value` is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `value` cut to what the budget allows: strings shortened, lists and objects to their first
 * entries, and what is not data (a function, a symbol) dropped.
 */
function cut(value: unknown, budget: Budget, depth: number): unknown {
  if (typeof value === "string") {
    const room = Math.max(0, Math.min(KEPT_STRING, budget.left));
    budget.left -= Math.min(value.length, room);
    return value.length <= room ? value : `${cutText(value, room)}${LEFT_OUT}`;
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (depth >= KEPT_DEPTH || budget.left <= 0) return LEFT_OUT;
  if (Array.isArray(value)) {
    const kept: unknown[] = value.slice(0, KEPT_ENTRIES).map((item) =>
      cut(item, budget, depth + 1)
    );
    if (value.length > KEPT_ENTRIES) kept.push(`(${value.length - KEPT_ENTRIES} more ${LEFT_OUT})`);
    return kept;
  }
  if (isRecord(value)) return cutRecord(value, budget, depth);
  return undefined;
}

/**
 * An object cut to its first entries, each cut in turn.
 */
function cutRecord(
  value: Readonly<Record<string, unknown>>,
  budget: Budget,
  depth: number,
): Record<string, unknown> {
  // Made with fromEntries, which defines own properties, so a key named __proto__ is data.
  return Object.fromEntries(
    Object.entries(value).slice(0, KEPT_ENTRIES).map((
      [key, field],
    ) => [key, cut(field, budget, depth + 1)]),
  );
}

/**
 * A tool result as it is kept for a retry: its text and its structured content cut to
 * KEPT_ANSWER_BUDGET, its pictures and files left out.
 */
export function keptResult(result: ToolResult): ToolResult {
  const budget: Budget = { left: KEPT_ANSWER_BUDGET };
  const structured = result.structuredContent === undefined
    ? {}
    : { structuredContent: cutRecord(result.structuredContent, budget, 1) };
  const content = result.content.slice(0, KEPT_ENTRIES).map((part) => ({
    type: part.type,
    text: String(cut(part.text, budget, 2)),
  }));
  return { content, ...structured, ...(result.isError === true ? { isError: true } : {}) };
}

/**
 * A response as it is kept for a retry by request id: its result cut as `keptResult` cuts.
 */
export function keptResponse(response: Response): Response {
  if (!("result" in response) || !isRecord(response.result)) return response;
  const budget: Budget = { left: KEPT_ANSWER_BUDGET };
  return { ...response, result: cutRecord(response.result, budget, 0) };
}
