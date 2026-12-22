/**
 * @module
 * Vault tree schema step 2 to 3: recipes (ADR-0511). The tree may hold a `recipes` root map, one
 * map per saved script with its header (name, description, author, scope) and the blob of its latest
 * version. A tree with none has no recipes, so the step writes nothing: no recipe is invented, and a
 * vault made before opens byte for byte the same. It exists to raise the schema, so a build that
 * does not know the map refuses the vault by name instead of dropping the recipes the next time it
 * saves the tree.
 */
import { defineStep } from "../step.ts";

export default defineStep({
  id: "tree003Recipes",
  from: 2,
  to: 3,
  describe: "give the vault a recipes map",
  why: "a build that reads only schema 2 would not know the recipes root map, so a device saving " +
    "the tree would write over what another had kept, unseen",
  shapes: {},
  // Nothing to write: a vault with no recipes reads as having none.
  migrate: (view) => {
    void view;
  },
});
