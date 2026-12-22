/**
 * @module
 * A stand-in for the diagrams plugin's kind (ADR-0391) in this package's paste tests: a paste of
 * Mermaid source makes a block of the kind named `mermaid`, whose definition is the diagrams
 * plugin's, which no package here may import. The stand-in is a note's rules under the kind's
 * name, with its source as its text and the plugin's size, joined as the app joins the plugin's
 * model part. The plugin's own definition is tested in `packages/plugin-diagrams` and with the
 * app's composition (`apps/desktop/plugins/tests/diagramModel.test.ts`). Importing this module
 * joins it.
 */
import { assertEquals } from "@std/assert";
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";

/**
 * The stand-in diagram kind: a note's rules, with no title and its source as its text.
 */
export const DIAGRAM_STAND_IN = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "mermaid",
  noun: Object.freeze({
    bare: "Mermaid diagram",
    indefinite: "a Mermaid diagram",
    plural: "Mermaid diagrams",
  }),
  defaultSize: { w: 480, h: 320 },
  solve: false,
  fields: {
    title: "none",
    body: true,
    collapsible: false,
    target: false,
    maxText: 50_000,
    diagram: true,
  },
});

assertEquals(
  joinModelParts([{
    plugin: "diagrams",
    release: "0.15.0",
    version: 1,
    blockKinds: ["mermaid"],
    commands: { names: [], prefixes: [] },
    kinds: [DIAGRAM_STAND_IN],
    migrations: [],
  }]),
  [],
);
