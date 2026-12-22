/**
 * @module
 * A stand-in for the shape's definition, which is the shapes plugin's model part (#1544,
 * ADR-0385), for this package's tests of what a kind that flips and turns does on a board: its
 * flags, its angle, its copies, its archived reads and its JSON Canvas marks. It has a text
 * block's rules under the shape's name, turns and flips as a shape does, and writes and reads its
 * own JSON Canvas node, and it joins this test process's model as the plugin's part joins the
 * app's. A core package's tests import no plugin package; the plugin's own definition and writers
 * are proved in `packages/plugin-shapes/tests/` and with the app's composition in
 * `apps/desktop/plugins/tests/`.
 */
import { assertEquals } from "@std/assert";
import { BLOCK_DEFINITIONS, canvasKind, defineBlock, flipText, rotationText } from "../blocks.ts";
import { joinModelParts } from "../plugin.ts";

/**
 * The stand-in: a text block's rules under the shape's name, resized freely, turning and flipping.
 */
export const STAND_IN_SHAPE = defineBlock({
  ...BLOCK_DEFINITIONS.textBlock,
  kind: "shape",
  noun: { bare: "shape", indefinite: "a shape", plural: "shapes" },
  resize: "free",
  rotatable: true,
  flips: true,
  formats: {
    jsonCanvas: {
      write: (block) => ({
        type: "text",
        text: block.text,
        notorious: { kind: "shape", style: block.style },
      }),
      read: (node, place) =>
        node.type === "text" && canvasKind(node, undefined) === "shape"
          ? { ...place, kind: "shape", text: node.text }
          : null,
    },
    markdown: { section: "Shapes", entry: (block) => `- ${block.text}` },
    csv: {
      columns: ["text", "rotation", "flip"],
      row: (block) => [block.text, rotationText(block), flipText(block)],
    },
  },
});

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
