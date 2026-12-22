/**
 * @module
 *
 * Conversions: a value read by a schema, then written in one canonical form, such as a color
 * typed as `#ABC` stored as `#aabbcc`. The conversion runs only after the schema has read the
 * value, so it sees the typed value and never the raw input, and it must not throw: anything
 * the schema reads converts.
 */
import * as valibot from "valibot";
import type { Schema } from "./schema.ts";

/**
 * `schema`, giving `map` of each value it reads instead of the value itself.
 */
export function convert<Input, Output>(
  schema: Schema<Input>,
  map: (value: Input) => Output,
): Schema<Output> {
  return valibot.pipe(schema, valibot.transform(map));
}
