/**
 * @module
 *
 * The page's stand-in for `jsonSchema.ts`. JSON Schema is written for the MCP gateway's tool list
 * and for the Core API document, both of which the core produces; the page never reads a schema's
 * `json`. `tools/bundlePage.ts` maps `jsonSchema.ts` to this file when it bundles the page, which
 * keeps `@valibot/to-json-schema` out of the first script. A page that asked for one would fail
 * here, by name, and not return a document that looked right.
 */
import { NotSupportedError } from "./errors/notoriousError.ts";
import type { JsonSchema } from "./jsonSchema.ts";
import type { Schema } from "./schema.ts";

/**
 * Refuses: the page does not write JSON Schema.
 */
export function jsonSchema(_schema: Schema<unknown>): JsonSchema {
  throw new NotSupportedError({
    message: "JSON Schema is written by the core, not the page",
    part: "page",
  });
}
