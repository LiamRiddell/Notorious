/**
 * @module
 * How the vault tree keeps the vault's recipes (ADR-0511, #1777). They live in the tree document's
 * `recipes` root map, one map per recipe id holding `name`, `description`, `author` and `scope` (the
 * header, shown and never applied) and `script` (the blob of the latest version of its script). Each
 * recipe is its own map, so two devices saving recipes at once both keep theirs, and a rename on one
 * device and a removal on another resolve as any map does. Read item by item, an entry that is not a
 * recipe reads as none, and an id such as `__proto__` stays an ordinary key. They are listed by
 * name, then by id, so every replica lists them alike; past MAX_RECIPES only the first are listed.
 *
 * Synced files are written once (priority 3): a script is a blob named by its hash, and an edit
 * writes a new blob and sets the entry's `script`, `author` and `scope`; the old blob stays.
 *
 * A removed recipe is moved to the `removedRecipes` root map (schema 4, ADR-0604): the same fields and
 * `removedAt`, so it can be listed and put back as the same recipe. At most MAX_RECIPES are kept; the
 * oldest removal is forgotten past that, and its script blob stays like every blob.
 */
import { LoroMap } from "loro-crdt";
import {
  MAX_RECIPES,
  RECIPE,
  type Recipe,
  REMOVED_RECIPE,
  type RemovedRecipe,
} from "@notorious/protocol/recipe";
import { check } from "@notorious/validation";

/**
 * The name of the tree document's root map that holds the vault's recipes.
 */
export const RECIPES_ROOT = "recipes";

/**
 * One stored recipe, read leniently: an entry that is not a map holding a name, a description, an
 * author, a scope and a script blob reads as none, as does one whose header claims more than the
 * schema allows (a list of boards past its limit, hidden characters in a name).
 */
export function readRecipe(id: string, value: unknown): Recipe | undefined {
  if (!(value instanceof LoroMap)) return undefined;
  const read = check(RECIPE, {
    id,
    name: value.get("name"),
    description: value.get("description") ?? "",
    author: value.get("author"),
    scope: value.get("scope"),
    script: value.get("script"),
  });
  return read.ok ? read.value : undefined;
}

/**
 * Orders recipes by name, as a person reads them, then by id, so every replica lists them alike.
 */
export function byRecipeName(first: Recipe, second: Recipe): number {
  const named = first.name.localeCompare(second.name, "en", { sensitivity: "base" });
  if (named !== 0) return named;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

/**
 * Every recipe a `recipes` root map holds, checked, by name, the first MAX_RECIPES of them.
 */
export function readRecipes(root: LoroMap | null): Recipe[] {
  const recipes: Recipe[] = [];
  for (const id of root?.keys() ?? []) {
    const recipe = readRecipe(id, root?.get(id));
    if (recipe !== undefined) recipes.push(recipe);
  }
  return recipes.sort(byRecipeName).slice(0, MAX_RECIPES);
}

/**
 * The name of the tree document's root map that holds the recipes the vault kept when they were
 * removed (ADR-0604).
 */
export const REMOVED_RECIPES_ROOT = "removedRecipes";

/**
 * One kept removal, read leniently: an entry that is not a map holding a recipe's fields and a
 * `removedAt` that reads as a whole number reads as none.
 */
export function readRemovedRecipe(id: string, value: unknown): RemovedRecipe | undefined {
  if (!(value instanceof LoroMap)) return undefined;
  const read = check(REMOVED_RECIPE, {
    id,
    name: value.get("name"),
    description: value.get("description") ?? "",
    author: value.get("author"),
    scope: value.get("scope"),
    script: value.get("script"),
    removedAt: value.get("removedAt") ?? 0,
  });
  return read.ok ? read.value : undefined;
}

/**
 * Every kept removal a `removedRecipes` root map holds, the latest first, then by id so every
 * replica lists them alike.
 */
function allRemovedRecipes(root: LoroMap | null): RemovedRecipe[] {
  const removed: RemovedRecipe[] = [];
  for (const id of root?.keys() ?? []) {
    const each = readRemovedRecipe(id, root?.get(id));
    if (each !== undefined) removed.push(each);
  }
  return removed.sort((first, second) =>
    second.removedAt - first.removedAt || (first.id < second.id ? -1 : first.id > second.id ? 1 : 0)
  );
}

/**
 * The kept removals of a `removedRecipes` root map, the latest first, at most MAX_RECIPES.
 */
export function readRemovedRecipes(root: LoroMap | null): RemovedRecipe[] {
  return allRemovedRecipes(root).slice(0, MAX_RECIPES);
}

/**
 * Keeps `recipe` as removed at `at` milliseconds in `root`, and forgets the oldest removals past
 * MAX_RECIPES. A removal already kept under the id is replaced.
 */
export function keepRemoval(root: LoroMap, recipe: Recipe, at: number): void {
  const stored = root.setContainer(recipe.id, new LoroMap());
  stored.set("name", recipe.name);
  stored.set("description", recipe.description);
  stored.set("author", recipe.author);
  stored.set("scope", recipe.scope);
  stored.set("script", recipe.script);
  stored.set("removedAt", Number.isSafeInteger(at) && at > 0 ? at : 0);
  for (const old of allRemovedRecipes(root).slice(MAX_RECIPES)) root.delete(old.id);
}
