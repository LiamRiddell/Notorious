/**
 * @module
 * A stand-in for the frames plugin's frame kind (#1544, ADR-0387) in the page's tests: the rail, its
 * flyouts and choices, the key map, the add placement, the card layer and the composed toolbar are
 * the app's, and the frame they are tested with is the frames plugin's, which no package here may
 * import. The stand-in has the plugin view's add tool (F with nothing selected, eighth on the rail,
 * the kit's Frame flyout of the presets as tiles, a preset placing its size), its card 24 units up
 * for its name band, its name edited whole, and the shared sections its toolbar holds (its style,
 * Align, Lock and Unlock); its drawing grips the frame's name band. The plugin's own view and
 * drawing, its format, contents, clip and fit sections and its menu rows, are tested in
 * `packages/plugin-frames`, and composed in `apps/desktop/plugins/tests/composition.test.ts`.
 * Importing this module composes the page with the stand-in, once.
 */
import { declareCommands } from "./declaredCommands.ts";
import type { ReactNode } from "react";
import type { BlockDrawing, SceneBlock, ShapePen } from "@notorious/canvas";
import {
  FRAME,
  FRAME_PRESET_SIZES,
  FRAME_PRESETS,
  type FramePreset,
  type Size,
} from "@notorious/model/blocks";
import { FallbackCard } from "../src/blocks/fallbackCard.tsx";
import type {
  AddTool,
  BlockKindView,
  EditRequest,
  ToolVariant,
} from "../src/blocks/shared/contract.ts";
import { plainInstance } from "../src/blocks/shared/plainInstance.ts";
import { ALIGN_SECTION, LOCK_SECTION, UNLOCK_SECTION } from "../src/blocks/shared/sections.ts";
import { styleSections } from "../src/blocks/shared/styleSections.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import { handInPluginWords, type PluginWordsSlice } from "../src/language.ts";
import { pluginWords } from "../src/plugins/pluginWords.ts";

/**
 * The stand-in's words (ADR-0401): the frames plugin's own, which no app test may import, said under stand-in ids with the same English.
 */
const STAND_IN_WORDS = {
  plugin: "frames",
  english: {
    "standIn.tool.frame":
      "{preset, select, custom {Custom} a4 {A4} letter {Letter} ratio_16_9 {16:9} ratio_4_3 {4:3} ratio_1_1 {1:1} mobile {Mobile} tablet {Tablet} desktop {Desktop} other {{preset}}}",
    "standIn.frame.name": "Frame",
  },
} as const satisfies PluginWordsSlice;

handInPluginWords([STAND_IN_WORDS]);

/**
 * The stand-in's words part.
 */
const STAND_IN_SAYS = pluginWords<typeof STAND_IN_WORDS>("frames");

/**
 * The frame's name, all of it selected.
 */
const NAME_SELECTED: EditRequest = Object.freeze({ field: "title", entry: "select-all" });

/**
 * Each preset as a tile of the Frame flyout, Custom first.
 */
export const FRAME_STAND_IN_CHOICES: readonly ToolVariant[] = Object.freeze(
  FRAME_PRESETS.map((preset) =>
    STAND_IN_SAYS.worded<ToolVariant>("standIn.tool.frame", {
      id: preset,
      icon: `glyph:frame-${preset.replace(/^ratio_/, "").replaceAll("_", "-")}`,
      tile: true,
    }, { preset })
  ),
);

/**
 * What a click with `variant` chosen places: the preset and its size, or nothing for Custom or a
 * name that is no preset.
 */
function presetFor(
  variant: string | undefined,
): { readonly preset: FramePreset; readonly size: Size } | undefined {
  const preset = FRAME_PRESETS.find((each) => each === variant);
  if (preset === undefined || preset === "custom") return undefined;
  return Object.freeze({ preset, size: FRAME_PRESET_SIZES[preset] });
}

/**
 * A name editor that draws nothing: the tests read what the editing asks, not the field.
 */
function NoEditor(): ReactNode {
  return null;
}

/**
 * The stand-in's toolbar: the shared sections the frame's holds.
 */
const TOOLBAR = Object.freeze([
  ...styleSections(FRAME.style),
  ALIGN_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The stand-in view of a frame.
 */
export const FRAME_STAND_IN_VIEW: BlockKindView<"frame"> = Object.freeze({
  kind: "frame",
  definition: FRAME,
  tool: STAND_IN_SAYS.worded<AddTool>("standIn.frame.name", {
    key: "F",
    keyWhen: "canvas",
    railPlace: 6,
    icon: "frame",
    kitFlyout: "frame",
    variants: FRAME_STAND_IN_CHOICES,
    addPreset: presetFor,
  }),
  card: Object.freeze({ Body: FallbackCard, offsetTop: -24, measuresHeight: false }),
  editing: Object.freeze({
    Editor: NoEditor,
    fields: Object.freeze(["title"] as const),
    onEnter: NAME_SELECTED,
    onPointer: () => NAME_SELECTED,
    textSize: () => null,
  }),
  opens: null,
  makes: Object.freeze([]),
  toolbar: TOOLBAR,
  mount: () => plainInstance([], TOOLBAR),
});

/**
 * The stand-in drawing of a frame: its name band grips it, a click never edits it and its tool
 * drags a box.
 */
const FRAME_STAND_IN_DRAWING: BlockDrawing = Object.freeze({
  kind: "frame",
  grip: Object.freeze({
    above: 28,
    below: 0,
    left: 0,
    right: 0,
    edge: 6,
    unit: "screen",
    minimumWidth: 40,
  }),
  nameLabel: null,
  clickEdits: false,
  addTool: Object.freeze({ cursor: "crosshair" }),
  drawShape: (card: ShapePen, block: SceneBlock, height: number) => {
    card.rect(0, 0, block.w, height).fill({ color: 0xf1f1f1 });
  },
  mapLook: () => ({ color: 0xc8c8c8, outline: true }),
  textLook: () => ({ title: null, body: null }),
  originalSize: () => null,
});

declareCommands(
  "frames",
  ["app.selection.frame", "app.selection.unwrap", "app.selection.collapse_in_frame"],
  ["board.frame.", "app.frame.", "app.frames."],
  ["frame"],
);

composePage([{
  plugin: "frames",
  commands: Object.freeze({ plugin: "frames", commands: Object.freeze([]) }),
  blockKinds: Object.freeze([{
    kind: "frame",
    drawing: FRAME_STAND_IN_DRAWING,
    view: FRAME_STAND_IN_VIEW,
  }]),
}]);
