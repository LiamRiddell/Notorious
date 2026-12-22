/**
 * @module
 * Vault tree schema step 3 to 4: removed recipes (ADR-0604). A removed recipe is kept as a map in a
 * `removedRecipes` root map, with the fields it had and `removedAt`, so it can be restored. A tree
 * with none has no removed recipes, so the step writes nothing: no removal is invented, and a vault
 * made before opens byte for byte the same. It exists to raise the schema, so a build that does not
 * know the map refuses the vault by name instead of saving the tree over a removal another device
 * kept, unseen.
 */
import { defineStep } from "../step.ts";

export default defineStep({
  id: "tree004RemovedRecipes",
  from: 3,
  to: 4,
  describe: "give the vault a removed recipes map",
  why: "a build that reads only schema 3 would not know the removedRecipes root map, so a device " +
    "saving the tree could drop the records another kept of recipes removed by mistake",
  shapes: {},
  // Nothing to write: a vault with no removed recipes reads as having none.
  migrate: (view) => {
    void view;
  },
});
