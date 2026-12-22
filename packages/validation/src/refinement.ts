/**
 * @module
 *
 * Refinements: a rule about a value as a whole that no single field can state, such as "names
 * a kind, a name or both". The rule runs only after the schema has read the value, so it sees
 * the typed value and never the raw input.
 */
import * as valibot from "valibot";
import type { Schema } from "./schema.ts";

/**
 * `schema` with one more rule: a value it reads is refused with `message` unless `test`
 * answers true for it.
 */
export function refine<Output>(
  schema: Schema<Output>,
  test: (value: Output) => boolean,
  message: string,
): Schema<Output> {
  return valibot.pipe(schema, valibot.check<Output, string>(test, message));
}
