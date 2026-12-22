/**
 * @module
 * A stand-in for the shape's definition, which is the shapes plugin's model part (#1544,
 * ADR-0385), for the app's own parts that ask whether a kind flips or turns: the selection's flip
 * rows and keys. It has a text block's rules under the shape's name, turning and flipping as a
 * shape does, and joins this test process's model as the plugin's part joins the app's. The app's
 * tests import no plugin package; the plugin's own definition is proved in
 * `packages/plugin-shapes/tests/` and with the app's composition in `apps/desktop/plugins/tests/`.
 */
import { declarationOf } from "@notorious/plugins";
import { assertEquals } from "@std/assert";
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";

/**
 * The stand-in: a text block's rules under the shape's name, resized freely, turning and flipping.
 */
export const STAND_IN_SHAPE = defineBlock({
  ...BLOCK_DEFINITIONS.textBlock,
  kind: "shape",
  interaction: {
    ...BLOCK_DEFINITIONS.textBlock.interaction,
    drawToAdd: "box",
    kindRows: ["flip-horizontal", "flip-vertical"],
  },
  noun: { bare: "shape", indefinite: "a shape", plural: "shapes" },
  resize: "free",
  rotatable: true,
  flips: true,
});

// A test that joined every package's own entry already keeps the real one (#1717).
if (declarationOf("shapes") === undefined) {
  assertEquals(
    joinModelParts([{
      plugin: "shapes",
      release: "0.15.0",
      version: 1,
      blockKinds: ["shape"],
      commands: { names: [], prefixes: [] },
      kinds: [STAND_IN_SHAPE],
      migrations: [],
    }]),
    [],
  );
}
