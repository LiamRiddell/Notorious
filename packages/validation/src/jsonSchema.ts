/**
 * @module
 *
 * A schema written out as JSON Schema: the description an MCP client shows its model for a tool's
 * input, and the one a client in another language checks the Core API against. The conversion is
 * `@valibot/to-json-schema`'s, so the JSON Schema always says what the schema reads.
 *
 * Some checks have no JSON Schema form (no lone surrogate, minus zero read as zero, the size of a
 * list checked before its items). They are left out, so the JSON Schema accepts slightly more than
 * the schema does, never less.
 */
import { toJsonSchema } from "@valibot/to-json-schema";
import type { Schema } from "./schema.ts";

/**
 * A JSON Schema document, as plain JSON.
 */
export type JsonSchema = Readonly<Record<string, unknown>>;

/**
 * The checks with no JSON Schema form: a custom test, a change to the value read, and "finite"
 * (JSON has no infinities, so every JSON number is finite already).
 */
const CHECKS_WITHOUT_JSON = ["check", "transform", "finite"];

/**
 * `schema` written out as JSON Schema (draft 07), without the `$schema` line, so it can sit
 * inside another document such as an MCP tool list.
 */
export function jsonSchema(schema: Schema<unknown>): JsonSchema {
  const document = toJsonSchema(schema, {
    errorMode: "throw",
    typeMode: "output",
    ignoreActions: CHECKS_WITHOUT_JSON,
    // A custom schema checks a list's or a dictionary's size before its items; the schema after
    // it in the same pipe says what the value is.
    overrideSchema: (context) => context.valibotSchema.type === "custom" ? {} : undefined,
  });
  const fields: [string, unknown][] = Object.entries(document);
  return Object.fromEntries(fields.filter(([key]) => key !== "$schema"));
}
