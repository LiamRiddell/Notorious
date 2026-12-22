/**
 * @module
 * A person runs a recipe (ADR-0511, ADR-0413 decision 17, #1777): `app.recipe.run` opens a session
 * of the core's own gateway for the person, with the scope the person holds (every board of the
 * vault on screen, writing), and runs the recipe through the same `notorious_run` an agent's script
 * runs through, so it is one change and one undo step, held to the same limits and the same
 * scope rules, and never takes the scope of whoever saved the recipe: that header is shown and
 * never applied.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Person
 *   participant Core
 *   participant Gateway as The core's gateway
 *   Person->>Core: app.recipe.run (recipe)
 *   Core->>Gateway: a session as the person, the person's own scope
 *   Core->>Gateway: notorious_run, recipe
 *   Gateway->>Gateway: the script read through vault_recipe_read, run in Code Mode
 *   Gateway-->>Core: the run's output, or why it applied nothing
 *   Core->>Gateway: close the session
 * ```
 */
import { BuiltInSession } from "./builtInAgent.ts";
import type { McpGateway, Scope } from "@notorious/mcp-gateway";
import { writerName } from "@notorious/mcp-gateway";
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * What `app.recipe.run` answers: what the script printed.
 */
export interface RecipeRunAnswer {
  readonly output: string;
}

/**
 * The scope a person's own run holds: every board of the vault on screen, writing. A person is
 * never narrower than this in their own vault; an agent's key is, and runs a recipe under its own.
 */
export function personScope(vault: string | null): Scope {
  return { readOnly: false, boards: "all", ...(vault === null ? {} : { vault }) };
}

/**
 * Runs recipe `recipe` for `person` in `vault` through `gateway`, a session of its own that is
 * closed however the run ends. Refused, with the gateway's words, when the recipe is missing or
 * the run applied nothing.
 */
export async function runRecipeAsPerson(
  gateway: McpGateway,
  person: string,
  vault: string | null,
  recipe: string,
): Promise<RecipeRunAnswer> {
  const session = await BuiltInSession.open(
    gateway,
    writerName(`${person} (recipe)`),
    personScope(vault),
    "code",
  );
  try {
    const answer = await session.call("notorious_run", { recipe, note: "Run a recipe" });
    if (answer.refusal !== null) {
      throw new InvalidOperationError({
        message: answer.refusal,
        context: { what: "recipe" },
      });
    }
    return { output: answer.text };
  } finally {
    await session.close();
  }
}
