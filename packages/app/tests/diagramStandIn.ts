/**
 * @module
 * A stand-in for the diagrams plugin's kind (ADR-0391) in the page's diagram tests: the board's
 * drawings of its diagrams, the agent's request for one and the export dialog's count are the
 * core's, and read a kind's definition for whether its text is a diagram's source; the diagram's
 * definition is the diagrams plugin's, which no package here may import. The stand-in is a kind
 * named `mermaid` whose text is its source, joined as the app joins the plugin's model part. The
 * plugin's own definition is tested in `packages/plugin-diagrams` and with the app's composition
 * (`apps/desktop/plugins/tests/diagramModel.test.ts`). Importing this module joins it.
 */
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { declarationOf } from "@notorious/plugins";

/**
 * The stand-in diagram kind: a note's rules, with no title and its source as its text.
 */
const DIAGRAM_STAND_IN = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "mermaid",
  noun: Object.freeze({
    bare: "Mermaid diagram",
    indefinite: "a Mermaid diagram",
    plural: "Mermaid diagrams",
  }),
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

/**
 * What the join refused: none, or the test that imports this module fails at once.
 */
export const DIAGRAM_STAND_IN_REFUSALS = declarationOf("diagrams") !== undefined
  ? []
  : joinModelParts([{
    plugin: "diagrams",
    release: "0.15.0",
    version: 1,
    blockKinds: ["mermaid"],
    commands: { names: [], prefixes: [] },
    kinds: [DIAGRAM_STAND_IN],
    migrations: [],
  }]);
