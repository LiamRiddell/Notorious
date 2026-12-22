/**
 * @module
 * A stand-in for the drawing's kind, which is the drawings plugin's (#1544, ADR-0390), for the
 * app's own parts that read drawings: the pen's line becoming a drawing (`inkDrawing.ts`), the
 * eraser (`eraseDrawings.ts`) and the whole selection's edits. Its definition has the drawing's
 * fields (drawn from points, no title or body) and its ink style over a note's rules, joined into
 * this test process's model as the plugin's part joins the app's; its view has the Pen slot's key,
 * the eraser's choice on E and the pen's presets as the style a line takes, composed into the page
 * as the plugin's view is. The app's tests import no plugin package; the plugin's own parts are
 * proved in `packages/plugin-drawings/tests/` and with the app's composition in
 * `apps/desktop/plugins/tests/`. Importing this module composes the page.
 */
import { declarationOf } from "@notorious/plugins";
import { assertEquals } from "@std/assert";
import { FALLBACK_DRAWING } from "@notorious/canvas";
import {
  BLOCK_DEFINITIONS,
  type BlockDefinition,
  blockDefinition,
  defineBlock,
  PEN_WIDTH,
  type StyleDeclarations,
} from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { PEN_TOOLS } from "@notorious/protocol";
import { penStyleFor } from "../src/blocks/shared/penPresets.ts";
import type { AddTool, BlockKindView, ToolVariant } from "../src/blocks/shared/contract.ts";
import { plainInstance } from "../src/blocks/shared/plainInstance.ts";
import { GROUP_SECTION, LOCK_SECTION, UNLOCK_SECTION } from "../src/blocks/shared/sections.ts";
import { styleSections } from "../src/blocks/shared/styleSections.ts";
import { ERASER, LASSO, PRECISE_ERASER } from "../src/eraserChoices.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import { handInPluginWords, type PluginWordsSlice } from "../src/language.ts";
import { pluginWords } from "../src/plugins/pluginWords.ts";

/**
 * The stand-in's words (ADR-0401): the drawings plugin's own, which no app test may import, said under stand-in ids with the same English.
 */
const STAND_IN_WORDS = {
  plugin: "drawings",
  english: {
    "standIn.pen.name": "Pen",
    "standIn.tool.stroke.pen": "Pen",
    "standIn.tool.stroke.highlighter": "Highlighter",
    "standIn.tool.stroke.eraser": "Eraser",
    "standIn.tool.stroke.preciseEraser": "Precision eraser",
    "standIn.tool.stroke.lasso": "Lasso",
    "standIn.pen.smart": "Smart drawing",
  },
} as const satisfies PluginWordsSlice;

handInPluginWords([STAND_IN_WORDS]);

/**
 * The stand-in's words part.
 */
const STAND_IN_SAYS = pluginWords<typeof STAND_IN_WORDS>("drawings");

/**
 * The stand-in definition: a note's rules under the drawing's name, fields and ink.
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
  defaultSize: { w: 40, h: 40 },
  minimumSize: { w: 1, h: 1 },
  resize: "keep-ratio",
  marquee: "touch",
  fields: { title: "none", body: false, collapsible: false, target: false, points: true },
  style: Object.freeze<StyleDeclarations>({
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

// A test that joined every package's own entry already keeps the real one (#1717).
if (declarationOf("drawings") === undefined) {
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
}

/**
 * The drawing's definition as the model holds it: the plugin's own when a test joined every
 * package's entry, since a view must hold the model's definition, or else the stand-in's.
 */
const MODEL_STROKE = modelStroke();

/**
 * The model's definition of the drawing, or the stand-in's while no package's entry joined.
 */
function modelStroke(): BlockDefinition<"stroke"> {
  const found = blockDefinition("stroke");
  return found !== undefined && isStroke(found) ? found : STAND_IN_STROKE;
}

/**
 * Whether `definition` is the drawing's.
 */
function isStroke(definition: BlockDefinition): definition is BlockDefinition<"stroke"> {
  return definition.kind === "stroke";
}

/**
 * The stand-in's toolbar: its style, Group, then Lock or Unlock, as the plugin's.
 */
const STAND_IN_TOOLBAR = Object.freeze([
  ...styleSections(MODEL_STROKE.style),
  GROUP_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The stand-in view: the Pen slot on P, its flyout's pen, highlighter, erasers and lasso in the
 * catalog's words, the Smart drawing row, and the pen's presets as the style a line takes.
 */
const STAND_IN_VIEW: BlockKindView<"stroke"> = Object.freeze({
  kind: "stroke",
  definition: MODEL_STROKE,
  tool: STAND_IN_SAYS.worded<AddTool>("standIn.pen.name", {
    key: "P",
    railPlace: 5,
    icon: "pen-line",
    variants: Object.freeze<ToolVariant[]>([
      STAND_IN_SAYS.worded<ToolVariant>("standIn.tool.stroke.pen", { id: "pen", icon: "pen-line" }),
      STAND_IN_SAYS.worded<ToolVariant>("standIn.tool.stroke.highlighter", {
        id: "highlighter",
        icon: "highlighter",
        key: "Shift+P",
      }),
      STAND_IN_SAYS.worded<ToolVariant>("standIn.tool.stroke.eraser", {
        id: ERASER,
        icon: "eraser",
        key: "E",
        tool: "erase",
      }),
      STAND_IN_SAYS.worded<ToolVariant>("standIn.tool.stroke.preciseEraser", {
        id: PRECISE_ERASER,
        icon: "eraser",
        tool: "erase",
      }),
      STAND_IN_SAYS.worded<ToolVariant>("standIn.tool.stroke.lasso", {
        id: LASSO,
        icon: "lasso",
        tool: "lasso",
      }),
    ]),
    get smart() {
      return STAND_IN_SAYS.translate("standIn.pen.smart");
    },
    presets: true,
    addStyle: penStyleFor,
  }),
  // A card that draws nothing: the groups plugin's empty card is not the core's (ADR-0392).
  card: Object.freeze({ Body: () => null, offsetTop: 0, measuresHeight: false }),
  editing: null,
  opens: null,
  makes: Object.freeze([]),
  toolbar: STAND_IN_TOOLBAR,
  mount: () => plainInstance([], STAND_IN_TOOLBAR),
});

composePage([{
  plugin: "drawings",
  commands: { plugin: "drawings", commands: [] },
  blockKinds: [{
    kind: "stroke",
    drawing: Object.freeze({ ...FALLBACK_DRAWING, kind: "stroke" }),
    view: STAND_IN_VIEW,
  }],
}]);
