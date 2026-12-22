/**
 * @module
 * Vault tree schema step 1 to 2: the rail's layout (ADR-0465). The tree's `settings` map may hold
 * `railLayout`, one plain value `{ version, pinned }`: the tool ids the person pinned to the rail,
 * in order. A tree with none has no vault layout, and the app seeds it from the device's. So the
 * step writes nothing: no setting is invented, and a vault made before opens byte for byte the
 * same. It exists to raise the schema, so a build that does not know the setting refuses the vault
 * read-only by name instead of dropping the setting the next time it saves the tree.
 */
import { defineStep } from "../step.ts";

export default defineStep({
  id: "tree002RailLayouts",
  from: 1,
  to: 2,
  describe: "give the vault a rail layout",
  why: "a build that reads only schema 1 would not know the settings map's railLayout, so a " +
    "device pinning tools would write over what another had kept, unseen",
  shapes: {},
  // Nothing to write: a vault with no layout reads as having none.
  migrate: (view) => {
    void view;
  },
});
