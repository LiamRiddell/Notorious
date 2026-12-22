/**
 * @module
 * Recipes (ADR-0511, ADR-0413 decision 17, #1777): scripts that worked, saved by the vault for
 * everyone who works in it. A recipe is an id, a name of 1 to 120 characters and a description of
 * at most 500, both shown as written, the author who saved it, the scope the script was saved
 * under, and the blob holding its latest script. The author and the scope are a header that is
 * shown and never applied: whoever runs a recipe runs it under their own scope. A vault keeps at
 * most MAX_RECIPES.
 *
 * ```mermaid
 * flowchart LR
 *   RUN["A script that worked"] -->|"vault.recipe.save"| BLOB["Script blob, JSON, by its hash"]
 *   BLOB --> TREE["The vault's tree: recipes, one map each"]
 *   TREE -->|"app.recipe.run"| SCOPE["Runs under the runner's own scope"]
 *   TREE -.->|"header: author, scope, shown only"| SCOPE
 * ```
 */
import { type InferReadonly, refine } from "@notorious/validation";
import { boolean, constant, list, number, object, oneOf, optional, text, union } from "./schema.ts";
import { isHiddenCharacter } from "./hiddenCharacters.ts";
import { ITEM_ID_PATTERN } from "./collaboration.ts";

/**
 * The most recipes one vault keeps.
 */
export const MAX_RECIPES = 200;

/**
 * The longest recipe name, in characters.
 */
export const MAX_RECIPE_NAME = 120;

/**
 * The longest recipe description, in characters.
 */
export const MAX_RECIPE_DESCRIPTION = 500;

/**
 * The longest script a recipe holds, in characters: the most a run takes (64 KB).
 */
export const MAX_RECIPE_SCRIPT = 64 * 1024;

/**
 * The longest author name, in characters.
 */
export const MAX_RECIPE_AUTHOR = 80;

/**
 * The most boards a recipe's saved scope names; a scope that names more reads as none.
 */
export const MAX_RECIPE_SCOPE_BOARDS = 200;

/**
 * The most command groups a recipe's saved scope names.
 */
export const MAX_RECIPE_SCOPE_GROUPS = 40;

/**
 * A recipe's id: letters, digits, `_` and `-`, as a block's.
 */
export const RECIPE_ID = text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A recipe's id" });

/**
 * Whether text is shown as written: no hidden characters (controls, zero-width and other invisible
 * characters, direction overrides, half of a broken character) and no spaces at its ends.
 */
function plainText(value: string): boolean {
  if (value.trim() !== value) return false;
  return Array.from(value).every((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * A recipe's name: 1 to MAX_RECIPE_NAME characters, shown as written.
 */
export const RECIPE_NAME = refine(
  text({ min: 1, max: MAX_RECIPE_NAME, description: "The recipe's name, 1 to 120 characters" }),
  plainText,
  "must have no hidden characters and no spaces at its ends",
);

/**
 * A recipe's description: at most MAX_RECIPE_DESCRIPTION characters, shown as written; empty for
 * none.
 */
export const RECIPE_DESCRIPTION = refine(
  text({
    max: MAX_RECIPE_DESCRIPTION,
    description: "What the recipe is for, at most 500 characters",
  }),
  (value) => value === "" || plainText(value),
  "must have no hidden characters and no spaces at its ends",
);

/**
 * The blob that holds a recipe's script: its SHA-256 and `.json`.
 */
export const RECIPE_SCRIPT_BLOB = text({ max: 69, pattern: /^[0-9a-f]{64}\.json$/ });

/**
 * Who saved a recipe: a person or an agent, with the name it went by.
 */
export const RECIPE_AUTHOR = object({
  kind: oneOf(["person", "agent"]),
  name: refine(
    text({ min: 1, max: MAX_RECIPE_AUTHOR, description: "Who saved the recipe" }),
    plainText,
    "must have no hidden characters and no spaces at its ends",
  ),
});

/**
 * What the saved scope reached: the boards, every one or a list, whether it only read, and the
 * command groups when it had them. Shown beside a recipe, never applied to a run.
 */
export const RECIPE_SCOPE = object({
  readOnly: boolean("Whether the scope only read"),
  boards: union([
    constant("all"),
    list(RECIPE_ID, { max: MAX_RECIPE_SCOPE_BOARDS }),
  ]),
  groups: optional(list(text({ min: 1, max: 32 }), { max: MAX_RECIPE_SCOPE_GROUPS })),
});

/**
 * One recipe as it travels: its id, name, description, author, scope and the blob of its script.
 * The script is read on its own, with `vault.recipe.read`.
 */
export const RECIPE = object({
  id: RECIPE_ID,
  name: RECIPE_NAME,
  description: RECIPE_DESCRIPTION,
  author: RECIPE_AUTHOR,
  scope: RECIPE_SCOPE,
  script: RECIPE_SCRIPT_BLOB,
});

/**
 * One recipe as it travels.
 */
export type Recipe = InferReadonly<typeof RECIPE>;

/**
 * The header of a recipe: who saved it and the scope it was saved under.
 */
export type RecipeHeader = Pick<Recipe, "author" | "scope">;

/**
 * A vault's recipes, by name, as the app snapshot and `vault.recipe.list` send them.
 */
export const RECIPES = list(RECIPE, { max: MAX_RECIPES });

/**
 * A recipe the vault kept when it was removed: the recipe as it was (its id, name, description,
 * author, scope and the blob of its latest script) and when it was removed, in milliseconds, 0 when
 * the time is not known. Its script blob is never deleted, so it can be put back (ADR-0604).
 */
export const REMOVED_RECIPE = object({
  id: RECIPE_ID,
  name: RECIPE_NAME,
  description: RECIPE_DESCRIPTION,
  author: RECIPE_AUTHOR,
  scope: RECIPE_SCOPE,
  script: RECIPE_SCRIPT_BLOB,
  removedAt: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * A removed recipe as it travels.
 */
export type RemovedRecipe = InferReadonly<typeof REMOVED_RECIPE>;

/**
 * A vault's removed recipes, the latest removed first, as `vault.recipe.deleted.list` sends them.
 */
export const REMOVED_RECIPES = list(REMOVED_RECIPE, { max: MAX_RECIPES });

/**
 * What a script's blob holds: the format's name, its version and the TypeScript text. Anything
 * else in the blob, or a script past MAX_RECIPE_SCRIPT, is refused.
 */
export const RECIPE_BLOB = object({
  format: constant("notorious.recipe"),
  version: constant(1),
  script: text({ max: MAX_RECIPE_SCRIPT }),
});

/**
 * What `vault.recipe.read` answers: the recipe's script, as the text it was saved as.
 */
export const RECIPE_SCRIPT_ANSWER = object({ script: text({ max: MAX_RECIPE_SCRIPT }) });

/**
 * What `vault.recipe.list` answers: the vault's recipes by name, each without its script.
 */
export const RECIPE_LIST_ANSWER = object({ recipes: RECIPES });

/**
 * What `vault.recipe.deleted.list` answers: the removed recipes the vault kept, latest first.
 */
export const REMOVED_RECIPE_LIST_ANSWER = object({ removed: REMOVED_RECIPES });
