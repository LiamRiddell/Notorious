/**
 * @module
 * The drawing's stories (#167, ADR-0106): a pen wave, a highlighter swipe over a sticky, a dot and
 * a straight blue line, drawn as cards close up and by the scene far out; P drawing a line, which
 * stays the pen and undo takes away; Shift+P drawing with the highlighter; and Shift holding a
 * line to 45 degrees. Every story runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { strokeKeepsItsColorAcrossTheSwap } from "../../../storybook/harness/strokeInkPlays.ts";
import {
  otherLineGoesAtOnce,
  recognizedLineFadesIntoItsShape,
  recognizedLineGoesAtOnceUnderReducedMotion,
} from "../../../storybook/harness/inkFadePlays.ts";
import {
  hoverFollowsTheInk,
  selectionFollowsTheInk,
} from "../../../storybook/harness/outlineLinePlays.ts";
import {
  eraserDimsTheBoardDrawing,
  eraserDimsTheCard,
} from "../../../storybook/harness/eraserPreviewPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  drawingsFarOut,
  eraserRemovesTwo,
  eraserSparesCards,
  everyDrawingDrawn,
  highlighterByShiftP,
  penDrawsALine,
  pressurePresetsDrawn,
  shiftHoldsTheLine,
} from "../../../storybook/harness/strokePlays.ts";
import {
  keepAsDrawingCrossFades,
  keepAsDrawingRestoresTheStroke,
  keepAsDrawingSwapsAtOnceReduced,
  offKeepsTheDrawing,
  penFlyoutHasSmartDrawing,
  roughRectangleBecomesAShape,
} from "../../../storybook/harness/smartDrawingPlays.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import {
  doublePressEditsAPreset,
  editorFitsTheWindow,
  highlighterHasItsOwnPresets,
  presetsAreChosenAndDraw,
  pressureSwitchFlips,
  rightOpensTheEditor,
} from "../../../storybook/harness/penPresetPlays.ts";
import {
  barSwitchesToolAndOpacity,
  fadedAndTurnedDrawn,
} from "../../../storybook/harness/strokeBarPlays.ts";
import { placeholderOfPlugin } from "../../../storybook/harness/blockStatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The drawings board at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Drawing",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "drawings", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every drawing as its card, the highlighter at 35 percent.
 */
export const EveryDrawing: Story<BoardStoryArgs> = {
  name: "Every drawing",
  play: everyDrawingDrawn,
};

/**
 * The pressure presets, each drawn: a pen's measured pressure, a mouse's even line and the
 * highlighter's one width (#3458).
 */
export const PressurePresets: Story<BoardStoryArgs> = {
  name: "Pressure presets",
  play: pressurePresetsDrawn,
};

/**
 * The drawings at 30%, where the scene draws them.
 */
export const FarOut: Story<BoardStoryArgs> = {
  name: "Far out",
  args: { zoom: 0.3 },
  play: drawingsFarOut,
};

/**
 * P draws a line that becomes one drawing; the pen stays, and undo takes it away.
 */
export const PenDraws: Story<BoardStoryArgs> = {
  name: "P draws a line",
  args: { rail: true },
  play: penDrawsALine,
};

/**
 * Shift+P draws with the highlighter.
 */
export const Highlighter: Story<BoardStoryArgs> = {
  name: "Shift+P highlights",
  args: { rail: true },
  play: highlighterByShiftP,
};

/**
 * Shift holds a line drawn at 50 degrees to 45.
 */
export const StraightLine: Story<BoardStoryArgs> = {
  name: "Shift holds the line",
  args: { rail: true },
  play: shiftHoldsTheLine,
};

/**
 * E picks the eraser; a swipe across two drawings removes both, and undo brings them back (#201).
 */
export const Eraser: Story<BoardStoryArgs> = {
  name: "E erases two drawings",
  args: { rail: true },
  play: eraserRemovesTwo,
};

/**
 * The Pen flyout's strip has Smart drawing third, off until pressed; the flyout stays open (#168).
 */
export const SmartDrawingRow: Story<BoardStoryArgs> = {
  name: "The Pen flyout has Smart drawing",
  args: { rail: true },
  play: penFlyoutHasSmartDrawing,
};

/**
 * With Smart drawing on, a rough rectangle becomes a rectangle shape at the box drawn; the board
 * offers Keep as drawing, and undo takes the shape away (#168).
 */
export const SmartDrawingShape: Story<BoardStoryArgs> = {
  name: "Smart drawing turns a rough rectangle into a shape",
  args: { rail: true },
  play: roughRectangleBecomesAShape,
};

/**
 * Keep as drawing swaps the shape for the stroke as it was, and undo removes the drawing (#168).
 */
export const SmartDrawingKeep: Story<BoardStoryArgs> = {
  name: "Keep as drawing restores the stroke",
  args: { rail: true },
  play: keepAsDrawingRestoresTheStroke,
};

/**
 * Keep as drawing cross fades: the shape fades out over duration-swap as the stroke enters (#3031).
 */
export const SmartDrawingKeepCrossFades: Story<BoardStoryArgs> = {
  name: "Keep as drawing cross fades",
  args: { rail: true },
  play: keepAsDrawingCrossFades,
};

/**
 * With motion reduced, Keep as drawing swaps at once (#3031).
 */
export const SmartDrawingKeepReduced: Story<BoardStoryArgs> = {
  name: "Keep as drawing, reduced motion",
  args: { rail: true },
  play: () => withReducedMotion(keepAsDrawingSwapsAtOnceReduced),
};

/**
 * With Smart drawing off, a rough rectangle stays a drawing (#168).
 */
export const SmartDrawingOff: Story<BoardStoryArgs> = {
  name: "Smart drawing off keeps the drawing",
  args: { rail: true },
  play: offKeepsTheDrawing,
};

/**
 * The Pen flyout shows three presets as dots; choosing the third draws the next line in red, 8
 * wide (#1100).
 */
export const PenPresets: Story<BoardStoryArgs> = {
  name: "The Pen flyout has three presets",
  args: { rail: true },
  play: presetsAreChosenAndDraw,
};

/**
 * A second press on a preset opens its editor of color and thickness (#1100).
 */
export const PenPresetEditor: Story<BoardStoryArgs> = {
  name: "A double press edits a preset",
  args: { rail: true },
  play: doublePressEditsAPreset,
};

/**
 * The editor is taller than a short window, so it ends inside the window and scrolls to Done (#3204).
 */
export const PenPresetEditorFits: Story<BoardStoryArgs> = {
  name: "The editor fits the window and scrolls",
  args: { rail: true },
  play: editorFitsTheWindow,
};

/**
 * Right on a preset opens its editor (#1100).
 */
export const PenPresetEditRow: Story<BoardStoryArgs> = {
  name: "Right opens the editor",
  args: { rail: true },
  play: rightOpensTheEditor,
};

/**
 * The highlighter keeps three presets of its own (#1100).
 */
export const HighlighterPresets: Story<BoardStoryArgs> = {
  name: "The highlighter has its own presets",
  args: { rail: true },
  play: highlighterHasItsOwnPresets,
};

/**
 * The editor's Pressure row turns the pen's pressure on and off (#1100).
 */
export const PenPressure: Story<BoardStoryArgs> = {
  name: "The Pressure row flips",
  args: { rail: true },
  play: pressureSwitchFlips,
};

/**
 * The eraser over a sticky erases nothing: it removes drawings only (#201).
 */
export const EraserSparesCards: Story<BoardStoryArgs> = {
  name: "The eraser spares a sticky",
  args: { rail: true },
  play: eraserSparesCards,
};

/**
 * A selected drawing's bar: Tool switches it to the highlighter and Opacity sets 25 percent, one
 * change each (#1899).
 */
export const BarToolAndOpacity: Story<BoardStoryArgs> = {
  name: "The bar switches the tool and sets opacity",
  args: { contextUi: true },
  play: barSwitchesToolAndOpacity,
};

/**
 * A drawing faded to half and one turned 30 degrees and flipped (#1899).
 */
export const FadedAndTurned: Story<BoardStoryArgs> = {
  name: "A faded drawing and a turned, flipped one",
  play: fadedAndTurnedDrawn,
};

/**
 * The eraser over a drawing fades its card to the dim while the pointer is down (#1827).
 */
export const EraserDimsTheCard: Story<BoardStoryArgs> = {
  name: "The eraser dims the card it will remove",
  args: { rail: true },
  play: eraserDimsTheCard,
};

/**
 * Below the kit's zoom the board's own drawing fades the same way (#1827).
 */
export const EraserDimsTheBoardDrawing: Story<BoardStoryArgs> = {
  name: "The eraser dims the drawing the board draws",
  args: { rail: true, zoom: 0.25 },
  play: eraserDimsTheBoardDrawing,
};

/**
 * A pen line of each palette color is the same color at 34%, where the board draws it, and at 36%,
 * where its card does (#3026).
 */
export const InkAcrossTheSwap: Story<BoardStoryArgs> = {
  name: "A stroke keeps its color across the 35% swap",
  args: { fixture: "stroke-ink", count: 0, zoom: 0.34 },
  play: strokeKeepsItsColorAcrossTheSwap,
};

/**
 * The line the pen lifted stays and fades out over `duration-swap` while its recognized shape
 * enters (#1827).
 */
export const LineFadesIntoItsShape: Story<BoardStoryArgs> = {
  name: "A recognized line fades into its shape",
  args: { rail: true },
  play: recognizedLineFadesIntoItsShape,
};

/**
 * With less motion asked for, the recognized line goes at once (#1827).
 */
export const LineGoesAtOnceUnderReducedMotion: Story<BoardStoryArgs> = {
  name: "Less motion swaps the recognized line at once",
  args: { rail: true },
  play: recognizedLineGoesAtOnceUnderReducedMotion,
};

/**
 * A line the board does not take for a shape goes at once as its drawing arrives (#1827).
 */
export const OtherLineGoesAtOnce: Story<BoardStoryArgs> = {
  name: "A line that is no shape goes as its drawing arrives",
  args: { rail: true },
  play: otherLineGoesAtOnce,
};

/**
 * The hover line follows a stroke's ink, outside it, and not the box the stroke is kept in (#1825).
 */
export const HoverFollowsTheInk: Story<BoardStoryArgs> = {
  name: "Hover follows the ink",
  play: () => hoverFollowsTheInk("stroke-highlight"),
};

/**
 * The selection line follows a stroke's ink, outside it, and not the box the stroke is kept in
 * (#1825).
 */
export const SelectionFollowsTheInk: Story<BoardStoryArgs> = {
  name: "Selection follows the ink",
  play: () => selectionFollowsTheInk("stroke-highlight"),
};

/**
 * A drawing while the Drawings plugin is off: the read only placeholder at the drawing's stored
 * box, naming the plugin and offering Open Labs (#3454).
 */
export const PluginOff: Story<BoardStoryArgs> = {
  name: "A drawing while the plugin is off",
  args: { zoom: 1, focus: "stroke-wave", pluginOff: "drawings" },
  play: () => placeholderOfPlugin("stroke-wave", "drawings"),
};
