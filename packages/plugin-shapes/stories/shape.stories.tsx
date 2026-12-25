/**
 * @module
 * The shape's stories (#49, #63, #131, ADR-0082): one shape of each of the 124 outlines, drawn by the
 * shape's view at the kit's zoom and by the scene far out, two of them styled, a shape dragged
 * across the board, a press in an oval's empty corner falling through (#53), the rail's Shapes
 * flyout, the More shapes library with its search, O adding an oval, the old outline cross fading to
 * the new and swapping at once with less motion, and the outlines named in another language (#1895). The star holds a long text and the cross none. Every story runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  aLargeOvalStaysSmoothAt400,
  collaboratorsFollowTheOutlines,
  findRingsFollowTheOutlines,
  hoverFollowsATurnedFlippedTriangle,
  hoverFollowsTheOutlines,
  hoverInAnOvalsCornerDrawsNoLine,
  selectionFollowsAnUndoneOutline,
  selectionFollowsARemoteResize,
  selectionFollowsTheOutlines,
} from "../../../storybook/harness/outlineLinePlays.ts";
import { timerStartFromBpmn } from "../../../storybook/harness/bpmnPlays.ts";
import {
  databaseFromFlowchart,
  dragMovesAShape,
  everyShapeDrawn,
  everyShapeFarOut,
  helloInARectangle,
  hexagonFromLibrary,
  ovalByItsKey,
  ovalCornerFallsThrough,
  ovalEditsInItsTextBox,
  shapeLibraryOpens,
  shapesFlyoutOpens,
} from "../../../storybook/harness/shapePlays.ts";
import {
  namesInTheLanguageShown,
  outlineCrossFades,
  reducedMotionSwapsAtOnce,
} from "../../../storybook/harness/shapeOutlinePlays.ts";
import {
  nineOutlinesKeepWordsWhole,
  oneWordsShareOneSize,
  shapeCaretAtThePress,
} from "../../../storybook/harness/shapeTextPlays.ts";
import {
  longShapeTextStaysInItsBox,
  placeholderOfPlugin,
} from "../../../storybook/harness/blockStatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The shape's stories: every outline, fitted to the screen.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Shape",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "shapes", count: 0, zoom: 0.7 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every outline at 70%, each card naming its outline and showing its text.
 */
export const EveryShape: Story<BoardStoryArgs> = {
  name: "Every shape",
  play: everyShapeDrawn,
};

/**
 * Every outline at 30%, where the scene draws them.
 */
export const FarOut: Story<BoardStoryArgs> = {
  name: "Far out",
  args: { zoom: 0.3 },
  play: everyShapeFarOut,
};

/**
 * The nine basic outlines that are not boxes, which the hover line and the selection line follow
 * (#1825).
 */
const OUTLINES = [
  "shape-circle",
  "shape-triangle",
  "shape-rhombus",
  "shape-parallelogram",
  "shape-trapezoid",
  "shape-pentagon",
  "shape-hexagon",
  "shape-octagon",
  "shape-star",
];

/**
 * The hover line follows each of the nine outlines, on their edge, and leaves the box's corner
 * clear (#1825).
 */
export const HoverFollowsTheOutline: Story<BoardStoryArgs> = {
  name: "Hover follows the outline",
  args: { fixture: "basic-shapes", zoom: 0.7 },
  play: () => hoverFollowsTheOutlines(OUTLINES),
};

/**
 * The selection line follows each of the nine outlines, outside their edge, and leaves the box's
 * corner clear (#1825).
 */
export const SelectionFollowsTheOutline: Story<BoardStoryArgs> = {
  name: "Selection follows the outline",
  args: { fixture: "basic-shapes", zoom: 0.7 },
  play: () => selectionFollowsTheOutlines(OUTLINES),
};

/**
 * A hover in the empty corner of an oval's box draws no line; one in its middle follows its
 * outline (#1825).
 */
export const HoverInAnOvalsCorner: Story<BoardStoryArgs> = {
  name: "Hover in an oval's empty corner draws no line",
  args: { fixture: "basic-shapes", zoom: 1 },
  play: hoverInAnOvalsCornerDrawsNoLine,
};

/**
 * An oval 1,000 by 1,000 at 400% has a smooth edge and a hover line on its curve (#1825).
 */
export const LargeOvalStaysSmooth: Story<BoardStoryArgs> = {
  name: "A large oval stays smooth at 400 percent",
  args: { fixture: "basic-shapes", zoom: 1 },
  play: aLargeOvalStaysSmoothAt400,
};

/**
 * The hover line stays on a triangle turned 45 degrees and flipped top to bottom (#1825).
 */
export const HoverOnATurnedFlippedTriangle: Story<BoardStoryArgs> = {
  name: "Hover on a triangle turned 45 degrees and flipped",
  args: { fixture: "basic-shapes", zoom: 1 },
  play: hoverFollowsATurnedFlippedTriangle,
};

/**
 * Find rings a rhombus along its four sides and a stored can, a library outline, along its
 * curved rims (#1825).
 */
export const FindRingsFollowTheOutline: Story<BoardStoryArgs> = {
  name: "Find rings a rhombus and a stored can along their outlines",
  args: { contextUi: true, chrome: true },
  play: findRingsFollowTheOutlines,
};

/**
 * A collaborator's and an agent's selection follow each outline, stacked a step apart on the
 * star both selected, and keep the box round a rectangle (#1825, ADR-0689).
 */
export const CollaboratorsFollowTheOutline: Story<BoardStoryArgs> = {
  name: "A collaborator's selection follows the outline",
  args: { fixture: "basic-shapes", zoom: 0.7 },
  play: collaboratorsFollowTheOutlines,
};

/**
 * The selected oval's line follows it while someone else makes it wider (#1825).
 */
export const SelectionFollowsARemoteResize: Story<BoardStoryArgs> = {
  name: "Selection follows an oval someone else resizes",
  args: { fixture: "basic-shapes", zoom: 0.7 },
  play: selectionFollowsARemoteResize,
};

/**
 * A rectangle made an oval and undone: its selection line is the rectangle's again (#1825).
 */
export const SelectionAfterAnUndoneOutline: Story<BoardStoryArgs> = {
  name: "Selection follows the rectangle after an undone outline",
  args: { fixture: "basic-shapes", zoom: 0.7 },
  play: selectionFollowsAnUndoneOutline,
};

/**
 * A shape dragged across the board moves by the distance dragged.
 */
export const Drag: Story<BoardStoryArgs> = {
  name: "Drag a shape",
  // The reference whiteboard's basic shapes only, so the rhombus stays where the drag finds it.
  args: { fixture: "basic-shapes" },
  play: dragMovesAShape,
};

/**
 * The rail's Shapes slot opens its flyout: the reference whiteboard's five outlines, then More
 * shapes (#63).
 */
export const ShapesFlyout: Story<BoardStoryArgs> = {
  name: "Shapes flyout",
  args: { fixture: "per-kind", zoom: 1, rail: true },
  play: shapesFlyoutOpens,
};

/**
 * More shapes opens the library: search, Recent, Basic and Flowchart, every outline drawn (#131).
 */
export const ShapeLibrary: Story<BoardStoryArgs> = {
  name: "More shapes library",
  args: { fixture: "per-kind", zoom: 1, rail: true },
  play: shapeLibraryOpens,
};

/**
 * The library searched for "hex": the hexagon picked and added to the board (#131).
 */
export const HexagonFromLibrary: Story<BoardStoryArgs> = {
  name: "Search the library and add a hexagon",
  args: { fixture: "per-kind", zoom: 1, rail: true },
  play: hexagonFromLibrary,
};

/**
 * O picks the oval, and a click on the board adds one there (#63).
 */
export const OvalByItsKey: Story<BoardStoryArgs> = {
  name: "O adds an oval",
  args: { fixture: "per-kind", zoom: 1, rail: true },
  play: ovalByItsKey,
};

/**
 * Every outline at 34%, just under where the cards take over, drawn by the scene (#53).
 */
export const AtThirtyFourPercent: Story<BoardStoryArgs> = {
  name: "At 34%",
  args: { zoom: 0.34 },
  play: everyShapeFarOut,
};

/**
 * A click in the oval's empty corner selects nothing; one in its middle selects it (#53).
 */
export const OvalCorner: Story<BoardStoryArgs> = {
  name: "An oval's corner falls through",
  args: { zoom: 1 },
  play: ovalCornerFallsThrough,
};

/**
 * Typing over a selected rectangle: "Hello", then Escape keeps it and the selection (#68).
 */
export const TypeHello: Story<BoardStoryArgs> = {
  name: "Type over a shape",
  args: { zoom: 1, focus: "shape-rectangle" },
  play: helloInARectangle,
};

/**
 * A double click in the oval edits its text inside the oval's text box (#68).
 */
export const EditAnOval: Story<BoardStoryArgs> = {
  name: "Edit an oval's text",
  args: { zoom: 1 },
  play: ovalEditsInItsTextBox,
};

/**
 * The library's picker on Flowchart, and a database added from it (#994).
 */
export const DatabaseFromFlowchart: Story<BoardStoryArgs> = {
  name: "Database from the Flowchart category",
  args: { fixture: "per-kind", zoom: 1, rail: true },
  play: databaseFromFlowchart,
};

/**
 * The library's picker on BPMN, its 50 symbols, a search for "timer" and a timer start event
 * added from it (#1251).
 */
export const TimerStartFromBpmn: Story<BoardStoryArgs> = {
  name: "Timer start event from the BPMN category",
  args: { fixture: "per-kind", zoom: 1, rail: true },
  play: timerStartFromBpmn,
};

/**
 * The rectangle switched to a rhombus: the old outline fades out over the new (#1895).
 */
export const OutlineCrossFade: Story<BoardStoryArgs> = {
  name: "Switching outline cross fades",
  args: { fixture: "basic-shapes", zoom: 1 },
  play: outlineCrossFades,
};

/**
 * With less motion asked for, the rhombus is drawn at once and nothing fades (#1895).
 */
export const OutlineSwapReducedMotion: Story<BoardStoryArgs> = {
  name: "Less motion swaps the outline at once",
  args: { fixture: "basic-shapes", zoom: 1 },
  play: reducedMotionSwapsAtOnce,
};

/**
 * In the accented language, the card and the mirror name the outline in it (#1895).
 */
export const NamesAccented: Story<BoardStoryArgs> = {
  name: "Outline names in the accented language",
  args: { fixture: "basic-shapes", zoom: 1, chrome: true },
  globals: { language: "en-XA" },
  play: namesInTheLanguageShown,
};

/**
 * Six default shapes with one word each draw at one type size (#1824).
 */
export const OneWordsOneSize: Story<BoardStoryArgs> = {
  name: "One word labels share one size",
  args: { fixture: "shape-text", count: 0, zoom: 0.7 },
  play: oneWordsShareOneSize,
};

/**
 * The nine basic outlines hold "A longer label here" with no word broken (#1824).
 */
export const NineOutlinesWholeWords: Story<BoardStoryArgs> = {
  name: "Nine outlines break no word",
  args: { fixture: "shape-text", count: 0, zoom: 0.7 },
  play: nineOutlinesKeepWordsWhole,
};

/**
 * A double click on a character of a shape's text puts the caret there; Escape keeps the shape
 * selected (#1824).
 */
export const CaretAtThePress: Story<BoardStoryArgs> = {
  name: "Double click puts the caret at the press",
  args: { fixture: "shape-text", count: 0, zoom: 0.7 },
  play: shapeCaretAtThePress,
};

/**
 * A shape while the Shapes plugin is off: the read only placeholder at the shape's stored box,
 * naming the plugin and offering Open Labs (#3454).
 */
export const PluginOff: Story<BoardStoryArgs> = {
  name: "A shape while the plugin is off",
  args: { fixture: "shape-text", count: 0, zoom: 1, focus: "shape-word-0", pluginOff: "shapes" },
  play: () => placeholderOfPlugin("shape-word-0", "shapes"),
};

/**
 * A shape holding 5,999 characters, almost the most a shape holds: it keeps its box and clips the
 * text with a fade (#3454).
 */
export const LongText: Story<BoardStoryArgs> = {
  name: "A shape with 5,999 characters",
  args: { fixture: "shape-long-text", count: 0, zoom: 1 },
  play: longShapeTextStaysInItsBox,
};
