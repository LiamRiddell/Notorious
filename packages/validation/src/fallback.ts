/**
 * @module
 *
 * Fallbacks: reading a value leniently, for data that should be read as far as it can be rather
 * than refused whole, such as a stored board that an older build or a hostile writer got partly
 * wrong. A field with a fallback is never a problem: anything its schema does not read, a
 * missing field included, becomes the fallback.
 */
import * as valibot from "valibot";
import type { Schema } from "./schema.ts";

/**
 * `schema`, answering `fallback` instead of a problem for any value it does not read, and for
 * a field left out of its object.
 */
export function withFallback<Output>(schema: Schema<Output>, fallback: Output): Schema<Output> {
  return valibot.fallback(schema, fallback);
}
