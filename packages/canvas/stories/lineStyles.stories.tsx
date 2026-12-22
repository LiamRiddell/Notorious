/**
 * @module
 * Solid, dashed and dotted lines (#96, ADR-0100) on the real board in both themes: each style in
 * four colors at widths 1, 4 and 24, and a line set dotted and 8 wide from the toolbar. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  flowingLines,
  lineAvoid,
  lineJumps,
  lineStylesSheet,
} from "../../../storybook/harness/connectorToolbarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The line styles sheet, fitted, with the context toolbar drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Line styles",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "line-styles", count: 0, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every style at three widths in four colors, then dotted 8 wide from the toolbar.
 */
export const EveryStyle: Story<BoardStoryArgs> = {
  name: "Every line style",
  play: () => lineStylesSheet(),
};

/**
 * Lines that flow (#514): a light runs along three of them, forward, backward and on a dashed
 * line, while the fourth stays still. The light is drawn on screen only.
 */
export const FlowingLines: Story<BoardStoryArgs> = {
  name: "Flowing lines",
  args: { fixture: "flowing-lines" },
  play: () => flowingLines(),
};

/**
 * Line jumps (#165): the upper of two crossing elbowed lines hops over the lower one in a small
 * arc, and a second pair with jumps off crosses plain.
 */
export const LineJumps: Story<BoardStoryArgs> = {
  name: "Line jumps",
  args: { fixture: "line-jumps" },
  play: () => lineJumps(),
};

/**
 * Going around blocks (#522): the upper elbowed line sets avoid and bends round the sticky
 * between its ends; the lower one, without it, runs through that sticky.
 */
export const GoAroundBlocks: Story<BoardStoryArgs> = {
  name: "Go around blocks",
  args: { fixture: "line-avoid" },
  play: () => lineAvoid(),
};
