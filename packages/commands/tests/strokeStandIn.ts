/**
 * @module
 * A stand-in for the drawing's definition, which is the drawings plugin's model part (#1544,
 * ADR-0368, ADR-0390), for this package's commands and planners that read drawings: adding one,
 * Smart drawing's recognizer passing over one under a line's end, and the kinds `board.block.add`
 * names. It has the drawing's fields (drawn from points, no title or body) and its ink style over a
 * note's rules, and joins this test process's model as the plugin's part joins the app's. A core
 * package's tests import no plugin package; the plugin's own definition and writers are proved
 * with the app's composition in `apps/desktop/plugins/tests/strokeModel.test.ts`.
 */
import { assertEquals } from "@std/assert";
import { PEN_TOOLS } from "@notorious/protocol";
import {
  BLOCK_DEFINITIONS,
  defineBlock,
  PEN_WIDTH,
  type StyleDeclarations,
} from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";

/**
 * The stand-in: a note's rules under the drawing's name, fields and ink.
 */
export const STAND_IN_STROKE = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "stroke",
  // The drawing's own row of the interaction model, as its plugin declares it (ADR-0417).
  interaction: {
    textInPlace: "none",
    typing: "none",
    activation: "nothing",
    onCreate: "select",
    drawToAdd: "ink",
    dots: "none",
    handles: "all",
    kindRows: [],
  },
  noun: { bare: "drawing", indefinite: "a drawing", plural: "drawings" },
  defaultSize: { w: 40, h: 40 },
  minimumSize: { w: 1, h: 1 },
  resize: "keep-ratio",
  fields: { title: "none", body: false, collapsible: false, target: false, points: true },
  style: Object.freeze<StyleDeclarations>({
    border: {
      type: "color",
      group: "shape",
      palette: "board",
      custom: true,
      none: false,
      auto: true,
      default: "auto",
    },
    borderWidth: {
      type: "number",
      group: "shape",
      minimum: 1,
      maximum: 24,
      step: 1,
      auto: false,
      default: PEN_WIDTH,
    },
    pen: { type: "choice", group: "shape", choices: PEN_TOOLS, default: "pen" },
  }),
  rotatable: false,
});

assertEquals(
  joinModelParts([{
    plugin: "drawings",
    release: "0.15.0",
    version: 1,
    blockKinds: ["stroke"],
    commands: { names: [], prefixes: [] },
    kinds: [STAND_IN_STROKE],
    migrations: [],
  }]),
  [],
);
