/**
 * @module
 *
 * Descriptions: the sentence a schema carries for people and for the JSON Schema an MCP client
 * shows its model. A description never changes what a schema reads.
 */
import * as valibot from "valibot";
import type { Schema } from "./schema.ts";

/**
 * `schema` with `description` attached, or `schema` itself when there is none.
 */
export function describe<Output>(schema: Schema<Output>, description?: string): Schema<Output> {
  return description === undefined
    ? schema
    : valibot.pipe(schema, valibot.description(description));
}
