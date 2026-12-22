/**
 * @module
 * What a refusal reply carries (ADR-0321): a message cut to MAX_CORE_ERROR, and the safe facts of
 * the typed refusal (#2991), counts and sizes from its context, numbers only, so the page can say
 * them in its own words without any text from a vault riding along.
 */
import * as validation from "@notorious/validation";
import { number } from "@notorious/validation";
import type { CoreErrorCode, CoreReply } from "./coreApi.ts";

/**
 * The longest error message a reply carries.
 */
export const MAX_CORE_ERROR = 2_000;

/**
 * The most facts a refusal carries.
 */
export const MAX_CORE_FACTS = 8;

/**
 * The safe facts of a typed refusal (#2991): counts and sizes only, each a whole or fractional
 * number from zero up, under a name of letters and digits. A fact that is text, nested, negative
 * or not a number is refused by this schema, and the page takes the refusal without facts.
 */
export const CORE_FACTS = validation.dictionary(
  number({ min: 0, max: Number.MAX_SAFE_INTEGER }),
  { max: MAX_CORE_FACTS, names: /^[A-Za-z][A-Za-z0-9]{0,31}$/ },
);

/**
 * The facts of a refusal's context that `CORE_FACTS` takes: at most MAX_CORE_FACTS numbers from
 * zero up, under a name of letters and digits. Text, nested values, negative or unsafe numbers and
 * names of anything an object inherits are left out.
 */
export function factsOfContext(context: Readonly<Record<string, unknown>>): Record<string, number> {
  const facts: Record<string, number> = {};
  for (const [name, value] of Object.entries(context)) {
    if (Object.keys(facts).length >= MAX_CORE_FACTS) break;
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (value < 0 || value > Number.MAX_SAFE_INTEGER) continue;
    if (validation.check(CORE_FACTS, { [name]: value }).ok) facts[name] = value;
  }
  return facts;
}

/**
 * Builds a refusal reply, cutting its message to the limit.
 */
export function coreErrorReply(
  id: number,
  code: CoreErrorCode,
  message: string,
  problem: string | null = null,
  retryAfter: number | null = null,
  facts: Readonly<Record<string, number>> = {},
): CoreReply {
  const error = { code, message: message.slice(0, MAX_CORE_ERROR), problem, retryAfter };
  // A refusal with no facts carries none, so its reply is as it was before they existed.
  return {
    type: "reply",
    id,
    ok: false,
    error: Object.keys(facts).length === 0 ? error : { ...error, facts },
  };
}
