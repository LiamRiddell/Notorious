/**
 * @module
 * The recipe commands (ADR-0511, ADR-0413 decision 17, #1777): a script that worked, saved in the
 * vault for everyone who works in it, listed, read, edited, renamed and removed. Each is a vault
 * command, so each is an MCP tool offered to an agent whose scope is the whole vault, and nothing
 * here is the person's alone. A recipe's author and the scope it was saved under are the header
 * the core writes from who calls (a person, or an agent and its scope), never from the input, and
 * they are shown beside the recipe and never applied: whoever runs one runs it under their own
 * scope.
 *
 * ```mermaid
 * flowchart LR
 *   SAVE["vault.recipe.save, update"] --> CORE["The core: header from the caller, script checked"]
 *   CORE --> TREE["The vault's tree and a script blob"]
 *   LIST["vault.recipe.list, read"] --> TREE
 *   RENAME["vault.recipe.rename, remove"] --> TREE
 * ```
 */
import {
  MAX_RECIPE_SCRIPT,
  RECIPE_DESCRIPTION,
  RECIPE_ID,
  RECIPE_NAME,
} from "@notorious/protocol/recipe";
import type { VaultCommand } from "./registry.ts";
import { object, optional, type Schema, text } from "./schema.ts";

/**
 * Builds a recipe command.
 */
function recipe<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  effect: "read" | "write" = "write",
): VaultCommand<Input> {
  return { kind: "vault", name, title, description, effect, input };
}

/**
 * The script a recipe holds: TypeScript text, the most a run takes.
 */
const SCRIPT = text({
  min: 1,
  max: MAX_RECIPE_SCRIPT,
  description: "The TypeScript script, as notorious_run takes it, at most 64 KB with no NUL",
});

/**
 * The names of the recipe commands.
 */
export const RECIPE_COMMAND_NAMES: ReadonlySet<string> = new Set([
  "vault.recipe.list",
  "vault.recipe.read",
  "vault.recipe.save",
  "vault.recipe.update",
  "vault.recipe.rename",
  "vault.recipe.remove",
  "vault.recipe.restore",
  "vault.recipe.deleted.list",
]);

/**
 * The recipe commands.
 */
export const RECIPE_COMMANDS: readonly VaultCommand[] = Object.freeze([
  recipe(
    "vault.recipe.list",
    "List recipes",
    "Answers `recipes`, the vault's saved scripts by name, each with its id, name, description, " +
      "the author who saved it (`kind` person or agent, and `name`) and the `scope` it was saved " +
      "under (`readOnly`, `boards` as `all` or a list, `groups`). The author and the scope are " +
      "shown and never applied: a recipe runs under the scope of whoever runs it. Nothing changes.",
    object({}),
    "read",
  ),
  recipe(
    "vault.recipe.read",
    "Read a recipe",
    "Answers `script`, a recipe's latest script as the TypeScript text it was saved as, to read " +
      "or to pass to notorious_run. Nothing changes.",
    object({ recipe: RECIPE_ID }),
    "read",
  ),
  recipe(
    "vault.recipe.save",
    "Save a recipe",
    "Saves a script that worked as a recipe every window and agent of the vault can list and run " +
      "again, named `name`. The author and the scope it is saved under are written from who calls " +
      "and shown beside it, never taken from the input. A vault keeps at most 200 recipes. " +
      "Answers `saved`, the new recipe's id, and `recipes`, the vault's recipes by name.",
    object({ name: RECIPE_NAME, description: optional(RECIPE_DESCRIPTION), script: SCRIPT }),
  ),
  recipe(
    "vault.recipe.update",
    "Save a new version of a recipe",
    "Saves a new version of a recipe's script. The old version stays in the vault, and the author " +
      "and scope shown are now the caller's. Answers `recipes`, the vault's recipes by name.",
    object({ recipe: RECIPE_ID, script: SCRIPT }),
  ),
  recipe(
    "vault.recipe.rename",
    "Rename a recipe",
    "Renames a recipe and, when given, sets what it is for. Answers `recipes`, the vault's " +
      "recipes by name.",
    object({ recipe: RECIPE_ID, name: RECIPE_NAME, description: optional(RECIPE_DESCRIPTION) }),
  ),
  recipe(
    "vault.recipe.remove",
    "Delete a recipe",
    "Removes a recipe from the vault, keeping a record of it that `vault.recipe.restore` puts " +
      "back. Answers `recipes`, the vault's recipes by name.",
    object({ recipe: RECIPE_ID }),
  ),
  recipe(
    "vault.recipe.deleted.list",
    "List deleted recipes",
    "Answers `removed`, the recipes removed from the vault and kept, latest removed first, each " +
      "with its id, name, description, author, scope and `removedAt` (milliseconds, 0 when not " +
      "known). A vault keeps the last 200. Nothing changes.",
    object({}),
    "read",
  ),
  recipe(
    "vault.recipe.restore",
    "Restore a deleted recipe",
    "Puts a removed recipe back as it was, refused when its name is taken. Answers `recipes`.",
    object({ recipe: RECIPE_ID }),
  ),
]);
