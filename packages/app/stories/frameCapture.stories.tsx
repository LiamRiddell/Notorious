/**
 * @module
 * Frames taking in cards (#110): a frame drawn around two stickies takes both in, and a sticky
 * dragged over it shows it as the target and joins it. Every story runs in both themes
 * (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  draggedStickyJoins,
  drawnFrameTakesTwo,
} from "../../../storybook/harness/frameCapturePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stickies of every color, three plain ones on the third row, with the tool rail.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/FrameCapture",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 0.5, rail: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A frame drawn around two stickies takes both in.
 */
export const DrawAroundTwo: Story<BoardStoryArgs> = {
  name: "Draw around two",
  play: drawnFrameTakesTwo,
};

/**
 * A sticky dragged over the frame shows the target and joins it.
 */
export const DragOneIn: Story<BoardStoryArgs> = {
  name: "Drag one in",
  play: draggedStickyJoins,
};
