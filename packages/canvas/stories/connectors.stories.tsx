/**
 * @module
 * Connectors as the board draws them (#41, ADR-0083), in both themes: a sticky joined to four
 * blocks and a line to a free end (ADR-0089), one connector for each kind of end, at 25%, where
 * the canvas draws them over its own cards, and at 100%, where they draw over the kit's cards. The plays check every end lies on
 * its block's edge, a side's end at that side's middle, and the line is on screen at both zooms.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  connectFromADot,
  connectorsFollowTheirBlocks,
  connectToABlockBody,
  drawWithTheLineTool,
  dropALineOnTheBoard,
} from "../../../storybook/harness/connectorPlays/connectorDropPlays.ts";
import {
  connectorsEndOnEdges,
  freeAConnectorEnd,
  reconnectAConnector,
  selectAndDeleteAConnector,
} from "../../../storybook/harness/connectorPlays/connectorEdgePlays.ts";
import {
  floatAPinnedLine,
  ghostWhereTheLineEnds,
  highlightBlocksACrossedLineGoesThrough,
  styleTheConnectorBeingDrawn,
} from "../../../storybook/harness/connectorPlays/connectorGhostPlays.ts";
import { holdALineEndOverABlock } from "../../../storybook/harness/connectorPlays/lineMarkPlays.ts";
import {
  dotGrowsAndGhostWaits,
  dotStaysUngrownUnderReducedMotion,
  quickCreateByKeyboard,
  quickCreateFromADot,
} from "../../../storybook/harness/quickCreatePlays.ts";
import { drawWithLinePresets } from "../../../storybook/harness/linePresetPlays.ts";
import { blocksBroughtCloseAreJoined } from "../../../storybook/harness/proximityPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stories' title and full-screen layout.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Connectors",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "connectors", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The connectors at 25%, drawn by the canvas over its plain cards.
 */
export const FarOut: Story<BoardStoryArgs> = {
  name: "At 25%",
  args: { zoom: 0.25 },
  play: connectorsEndOnEdges,
};

/**
 * The connectors at 100%, drawn over the kit's cards.
 */
export const CloseUp: Story<BoardStoryArgs> = {
  name: "At 100%",
  args: { zoom: 1 },
  play: connectorsEndOnEdges,
};

/**
 * A line clicked, deleted, brought back by undo, right-clicked and removed by someone else (#44).
 */
export const SelectAConnector: Story<BoardStoryArgs> = {
  name: "Select a connector",
  args: { zoom: 1, contextUi: true },
  play: selectAndDeleteAConnector,
};

/**
 * A line's end dragged from Book to Pack's left side, and back with undo (#48).
 */
export const ReconnectAConnector: Story<BoardStoryArgs> = {
  name: "Reconnect a connector",
  args: { zoom: 0.5 },
  play: reconnectAConnector,
};

/**
 * A line's end dragged to the empty board with Shift held: it stays there, free, at 45 degrees,
 * and goes back to Book with undo (#109).
 */
export const FreeAConnectorEnd: Story<BoardStoryArgs> = {
  name: "Free a connector's end",
  args: { zoom: 0.5 },
  play: freeAConnectorEnd,
};

/**
 * A line dropped on the empty board opens the picker of blocks it can end on; Sticky adds one
 * joined to Book, and a second drop dismissed keeps a free end (#118).
 */
export const DropAConnectorOnTheBoard: Story<BoardStoryArgs> = {
  name: "Drop a connector on the board",
  args: { zoom: 0.5, contextUi: true },
  play: dropALineOnTheBoard,
};

/**
 * L picks the line tool: a free line on the empty board, then a line from Plan to Book (#73).
 */
export const LineTool: Story<BoardStoryArgs> = {
  name: "Line tool",
  args: { zoom: 0.5 },
  play: drawWithTheLineTool,
};

/**
 * The line tool's presets: a Divider held level by Shift, an Elbow arrow from Plan to Book, then
 * L drawing as before (#73).
 */
export const LinePresets: Story<BoardStoryArgs> = {
  name: "Line tool presets",
  args: { zoom: 0.5 },
  play: drawWithLinePresets,
};

/**
 * Ask's right dot hovered shows the copy its click would add; two clicks add two copies in a row,
 * each joined to Ask (#79).
 */
export const QuickCreate: Story<BoardStoryArgs> = {
  name: "Quick create",
  args: { zoom: 0.5 },
  play: quickCreateFromADot,
};

/**
 * Book dragged past Plan: the line follows it in every frame and its end flips side (#52).
 */
export const ConnectorsFollow: Story<BoardStoryArgs> = {
  name: "Connectors follow",
  args: { zoom: 0.5 },
  play: connectorsFollowTheirBlocks,
};

/**
 * Ask hovered shows its four dots; its right dot dragged to Book draws a connector (#113).
 */
export const ConnectFromADot: Story<BoardStoryArgs> = {
  name: "Connect from a dot",
  args: { zoom: 0.5 },
  play: connectFromADot,
};

/**
 * Ask's right dot dragged onto the middle of Book: the connector ends on the whole block (#504).
 */
export const ConnectToABlockBody: Story<BoardStoryArgs> = {
  name: "Connect to a block's body",
  args: { zoom: 0.5 },
  play: connectToABlockBody,
};

/**
 * Ask's bottom dot dragged down through Plan: Plan is highlighted while the line goes through
 * it, and the highlight ends when the line is let go (#519).
 */
export const HighlightCrossedBlocks: Story<BoardStoryArgs> = {
  name: "Highlight blocks a drag crosses",
  args: { zoom: 0.5 },
  play: highlightBlocksACrossedLineGoesThrough,
};

/**
 * The connector being drawn takes the style set with the preview style command, and returns to
 * the default when it is cleared (#515).
 */
export const StyleTheLineBeingDrawn: Story<BoardStoryArgs> = {
  name: "Style the line being drawn",
  args: { zoom: 0.5 },
  play: styleTheConnectorBeingDrawn,
};

/**
 * A line pinned to Plan's top and Ask's bottom set floating from its menu (#523): both ends then
 * leave their blocks where the line toward the other crosses the outline.
 */
export const FloatEnds: Story<BoardStoryArgs> = {
  name: "Float ends",
  args: { zoom: 0.5, contextUi: true },
  play: floatAPinnedLine,
};

/**
 * A line dragged from Book over the empty board shows a ghost where its block would go, kept
 * while the picker is open; Escape mid-drag leaves nothing (#528).
 */
export const GhostAtTheEnd: Story<BoardStoryArgs> = {
  name: "Ghost at the line's end",
  args: { zoom: 0.5, contextUi: true },
  play: ghostWhereTheLineEnds,
};

/**
 * One block of each kind: with "Connect blocks brought close" on, a sticky dropped near the note
 * is joined to it as a change of its own (#508, #1377).
 */
export const JoinBroughtClose: Story<BoardStoryArgs> = {
  name: "Join blocks brought close",
  args: { fixture: "per-kind", count: 0 },
  play: blocksBroughtCloseAreJoined,
};

/**
 * Ask's right dot hovered grows from its size to its hover size in steps and never shrinks; the
 * ghost of the next block waits for its delay (#1726).
 */
export const DotGrowsGhostWaits: Story<BoardStoryArgs> = {
  name: "Dot grows, ghost waits",
  args: { zoom: 0.5 },
  play: dotGrowsAndGhostWaits,
};

/**
 * Under reduced motion the hovered dot does not grow, and the ghost still shows after its delay
 * (#1726).
 */
export const DotUnderReducedMotion: Story<BoardStoryArgs> = {
  name: "Dot under reduced motion",
  args: { zoom: 0.5 },
  play: dotStaysUngrownUnderReducedMotion,
};

/**
 * Alt+Shift and Right Arrow with Ask selected make the same block and line as the press on the
 * dot, selected, and one Ctrl+Z takes both away (#1726).
 */
export const QuickCreateByKeyboard: Story<BoardStoryArgs> = {
  name: "Quick create by keyboard",
  args: { zoom: 0.5 },
  play: quickCreateByKeyboard,
};

/**
 * A selected, labeled line that bends, its end held over a block, at 25%: every mark keeps its
 * size on screen, and the label is too small to read, so it is not drawn (#1831, ADR-0697).
 */
export const LineMarksFarOut: Story<BoardStoryArgs> = {
  name: "Line marks at 25%",
  args: { fixture: "line-marks", zoom: 0.25, focus: ["far-ask", "far-book"] },
  play: () => holdALineEndOverABlock("far"),
};

/**
 * The same at 100%: the end and bend handles are a block's resize handles, the snap dots are a
 * block's connection dots, and the label hides the line under it (#1831, ADR-0697).
 */
export const LineMarks: Story<BoardStoryArgs> = {
  name: "Line marks at 100%",
  args: { fixture: "line-marks", zoom: 1, focus: ["near-ask", "near-book"] },
  play: () => holdALineEndOverABlock("near"),
};

/**
 * The same at 400%, where the handles and dots are the size they are at 100% and the label has
 * grown with the board (#1831, ADR-0697).
 */
export const LineMarksCloseUp: Story<BoardStoryArgs> = {
  name: "Line marks at 400%",
  args: { fixture: "line-marks", zoom: 4, focus: ["near-ask", "near-book"] },
  play: () => holdALineEndOverABlock("near"),
};
