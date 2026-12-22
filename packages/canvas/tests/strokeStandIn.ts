/**
 * @module
 * A stand-in for the drawing's kind, which is the drawings plugin's (#1544, ADR-0390), for the
 * canvas's own pen input: the scene's live line under the pen, Shift holding it straight, Escape
 * mid-line and the pen's pressure. Its definition has the drawing's fields (drawn from points, no
 * title or body, kept to its proportions) over a note's rules, joined into this test process's
 * model as the plugin's part joins the app's, and its drawing is the fallback's look with the pen's
 * add tool (a press draws a line freehand until the release), joined into the canvas's table as the
 * plugin's drawing is. The canvas's tests import no plugin package; the plugin's own drawing is
 * proved in `packages/plugin-drawings/tests/strokeDrawing.test.ts`.
 */
import { assertEquals } from "@std/assert";
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { type BlockDrawing, FALLBACK_DRAWING } from "../src/blocks/drawing.ts";
import { joinBlockDrawings } from "../src/blocks/registry.ts";

/**
 * The stand-in definition: a note's rules under the drawing's name and fields.
 */
export const STAND_IN_STROKE = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "stroke",
  interaction: {
    ...BLOCK_DEFINITIONS.note.interaction,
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
  minimumSize: { w: 1, h: 1 },
  resize: "keep-ratio",
  fields: { title: "none", body: false, collapsible: false, target: false, points: true },
  rotatable: false,
});

/**
 * The stand-in drawing: the fallback's look, with the pen's add tool and no click edit.
 */
export const STAND_IN_STROKE_DRAWING: BlockDrawing = Object.freeze({
  ...FALLBACK_DRAWING,
  kind: "stroke",
  clickEdits: false,
  addTool: Object.freeze({ cursor: "crosshair" }),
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
assertEquals(joinBlockDrawings([STAND_IN_STROKE_DRAWING]), []);
