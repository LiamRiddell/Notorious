/**
 * @module
 * The vault tree migration registry (#1149, ADR-0305): every step from schema 1 to the schema this
 * build writes, in order. Vault format 3 started the tree again at schema 1 with no step behind it
 * (ADR-0404 §1).
 *
 * Do not edit the two marked lines by hand. `deno task migration:new --for tree "what changes"`
 * writes the step's file, its test and its fixture, adds the import and the entry here, and
 * raises `FORMAT_VERSIONS.treeSchema`.
 */
import type { Migration } from "./step.ts";
import tree002RailLayouts from "./steps/tree002RailLayouts.ts";
import tree003Recipes from "./steps/tree003Recipes.ts";
import tree004RemovedRecipes from "./steps/tree004RemovedRecipes.ts";
// migration:imports (the scaffold adds an import above this line)

/**
 * The registered steps, in order, each from the schema the one before reached.
 */
export const REGISTERED_TREE_STEPS: readonly Migration[] = Object.freeze([
  tree002RailLayouts,
  tree003Recipes,
  tree004RemovedRecipes,
  // migration:steps (the scaffold adds a step above this line)
]);

/**
 * Every vault tree step this build knows, in order.
 */
export const TREE_MIGRATIONS: readonly Migration[] = REGISTERED_TREE_STEPS;
