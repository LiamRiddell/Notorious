/**
 * @module
 * Running a saved recipe through `notorious_run` (ADR-0511, ADR-0413 decision 17, #1777): a run
 * names a `script` or a `recipe`, never both and never neither. A recipe's script is read through
 * the gateway's own `vault_recipe_read` tool as the session reads anything, so the same scope,
 * group and budget rules apply, and the script then runs under the session's own scope: what the
 * recipe's author could reach is a header that is shown and never applied. A recipe that is missing,
 * or that the session may not read, is refused with the tool's own words.
 *
 * ```mermaid
 * flowchart LR
 *   RUN["notorious_run: script or recipe"] -->|"script"| SCRIPT["the script as given"]
 *   RUN -->|"recipe"| READ["vault_recipe_read, as this session"]
 *   READ --> SCRIPT
 *   SCRIPT --> CODE["Code Mode, under this session's scope"]
 * ```
 */
import { ownField } from "@notorious/validation";
import type { AgentSession } from "./session.ts";
import { callTool, refused, type ToolContext, type ToolResult } from "./tools.ts";

/**
 * What a run names: a script of its own, or a saved recipe's id.
 */
export interface RunSource {
  readonly script?: string | undefined;
  readonly recipe?: string | undefined;
}

/**
 * The run with its script in hand, or the refusal that answers it.
 */
export type ScriptResolved<Input extends RunSource> =
  | { readonly ok: true; readonly input: Input & { readonly script: string } }
  | { readonly ok: false; readonly result: ToolResult };

/**
 * Puts a recipe's script into the run that names it. A run that names a script is returned as it
 * is; one that names both or neither is refused `invalid`.
 */
export async function resolveScript<Input extends RunSource>(
  context: ToolContext,
  session: AgentSession,
  input: Input,
): Promise<ScriptResolved<Input>> {
  const { script, recipe } = input;
  if (script !== undefined && recipe !== undefined) {
    return {
      ok: false,
      result: refused("invalid", "give a script or a recipe to run, not both"),
    };
  }
  if (script !== undefined) return { ok: true, input: { ...input, script } };
  if (recipe === undefined) {
    return { ok: false, result: refused("invalid", "give a script or the id of a recipe to run") };
  }
  const read = await callTool(context, session, "vault_recipe_read", { recipe });
  if (read === undefined) {
    return { ok: false, result: refused("missing", "recipes are not available to this session") };
  }
  if (read.isError === true) return { ok: false, result: read };
  // A command's answer is the structured content's `value`.
  const text = ownField(ownField(read.structuredContent, "value"), "script");
  if (typeof text !== "string") {
    return { ok: false, result: refused("invalid", "the recipe's script could not be read") };
  }
  return { ok: true, input: { ...input, script: text } };
}
