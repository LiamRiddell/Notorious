/**
 * @module
 * The vault worker's messages about recipes (ADR-0511, #1777), kept apart from `vaultMessages.ts`
 * so that file stays within its size. They are read field by field by the same `variant` as every
 * other message, and handed to `recipeRequest`, which runs them on the vault's `RecipeStore`.
 *
 * | Message | Fields | Answer |
 * | --- | --- | --- |
 * | `vault.recipe.list` | nothing | the recipes by name, each without its script |
 * | `vault.recipe.save` | `recipe` (its id), `name`, `description`, `author`, `scope`, `script` | the recipes by name |
 * | `vault.recipe.update` | `recipe`, `author`, `scope`, `script` | the recipes by name |
 * | `vault.recipe.rename` | `recipe`, `name`, `description` (or left out) | the recipes by name |
 * | `vault.recipe.remove` | `recipe` | the recipes by name |
 * | `vault.recipe.restore` | `recipe` | the recipes by name, the removed one back among them |
 * | `vault.recipe.deleted.list` | nothing | the removed recipes the vault kept, latest first |
 * | `vault.recipe.read` | `recipe` | its latest script, as the text it was saved as |
 *
 * A save, an update, a rename and a removal edit the tree, so a tree another device updated past
 * what this build reads refuses them by name before anything changes.
 */
import { literal, number, object, optional, text } from "@notorious/validation";
import {
  MAX_RECIPE_SCRIPT,
  RECIPE_AUTHOR,
  RECIPE_DESCRIPTION,
  RECIPE_ID,
  RECIPE_NAME,
  RECIPE_SCOPE,
} from "@notorious/protocol/recipe";
import type { VaultMessage } from "./vaultMessages.ts";
import type { VaultService } from "./vaultService.ts";

/**
 * A request id: a whole number from 0 to 2^53 - 1, chosen by the core.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A recipe's script on the wire: text, checked against its own limit again by the store.
 */
const SCRIPT = text({ max: MAX_RECIPE_SCRIPT });

/**
 * The schemas of the recipe messages, for the worker's `variant` to spread in.
 */
export const RECIPE_MESSAGES = [
  object({ type: literal("vault.recipe.list"), id: REQUEST_ID }),
  object({
    type: literal("vault.recipe.save"),
    id: REQUEST_ID,
    recipe: RECIPE_ID,
    name: RECIPE_NAME,
    description: RECIPE_DESCRIPTION,
    author: RECIPE_AUTHOR,
    scope: RECIPE_SCOPE,
    script: SCRIPT,
  }),
  object({
    type: literal("vault.recipe.update"),
    id: REQUEST_ID,
    recipe: RECIPE_ID,
    author: RECIPE_AUTHOR,
    scope: RECIPE_SCOPE,
    script: SCRIPT,
  }),
  object({
    type: literal("vault.recipe.rename"),
    id: REQUEST_ID,
    recipe: RECIPE_ID,
    name: RECIPE_NAME,
    description: optional(RECIPE_DESCRIPTION),
  }),
  object({ type: literal("vault.recipe.remove"), id: REQUEST_ID, recipe: RECIPE_ID }),
  object({ type: literal("vault.recipe.read"), id: REQUEST_ID, recipe: RECIPE_ID }),
  object({ type: literal("vault.recipe.restore"), id: REQUEST_ID, recipe: RECIPE_ID }),
  object({ type: literal("vault.recipe.deleted.list"), id: REQUEST_ID }),
] as const;

/**
 * The recipe message types the worker takes.
 */
export const RECIPE_MESSAGE_TYPES: readonly string[] = [
  "vault.recipe.list",
  "vault.recipe.save",
  "vault.recipe.update",
  "vault.recipe.rename",
  "vault.recipe.remove",
  "vault.recipe.read",
  "vault.recipe.restore",
  "vault.recipe.deleted.list",
];

/**
 * The recipe messages that edit the vault's tree.
 */
export const RECIPE_EDIT_TYPES: readonly string[] = [
  "vault.recipe.save",
  "vault.recipe.update",
  "vault.recipe.rename",
  "vault.recipe.remove",
  "vault.recipe.restore",
];

/**
 * Whether `message` is one of the recipe messages, `recipeRequest` taking it as it is.
 */
export function isRecipeMessage<Message extends { readonly type: string }>(
  message: Message,
): message is Extract<Message, { readonly type: `vault.recipe.${string}` }> {
  return message.type.startsWith("vault.recipe.");
}

/**
 * Runs one recipe message on the vault's recipes and answers what it produced: the recipes by
 * name, or a script for `vault.recipe.read`.
 */
export async function recipeRequest(
  vault: VaultService,
  message: Extract<VaultMessage, { readonly type: `vault.recipe.${string}` }>,
): Promise<unknown> {
  const recipes = vault.recipes;
  switch (message.type) {
    case "vault.recipe.save": {
      const { recipe: id, name, description, author, scope, script } = message;
      return { recipes: await recipes.save({ id, name, description, author, scope }, script) };
    }
    case "vault.recipe.update": {
      const { recipe: id, author, scope, script } = message;
      return { recipes: await recipes.update(id, { author, scope }, script) };
    }
    case "vault.recipe.rename":
      return { recipes: await recipes.rename(message.recipe, message.name, message.description) };
    case "vault.recipe.remove":
      return { recipes: await recipes.remove(message.recipe) };
    case "vault.recipe.restore":
      return { recipes: await recipes.restore(message.recipe) };
    case "vault.recipe.deleted.list":
      return { removed: recipes.removed() };
    case "vault.recipe.read":
      return { script: await recipes.read(message.recipe) };
    default:
      return { recipes: recipes.list() };
  }
}
