/**
 * @module
 * Frames hiding their contents (#128): Hide contents covers frame "Sprint", its stickies leave
 * the screen and every press, marquee and Select all; a note dropped on it stays out; dragged by
 * its name it carries what it hides; and someone hiding it under a drag stops the drag. Every
 * story runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  hiddenFrameDropAndMove,
  hideFrameContents,
  hidingStopsADrag,
} from "../../../storybook/harness/hiddenFramePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Frame "Sprint" with three stickies, a note outside, and frame "Review", with the toolbar drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/HiddenFrame",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frame-contents", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Hide contents, a click where a sticky was, Select all, then shown again.
 */
export const HideContents: Story<BoardStoryArgs> = {
  name: "Hide contents",
  play: hideFrameContents,
};

/**
 * A note dropped on the hidden frame, then the frame moved with what it hides.
 */
export const DropAndMove: Story<BoardStoryArgs> = {
  name: "Drop on it and move it",
  play: hiddenFrameDropAndMove,
};

/**
 * Hidden by someone else in the middle of a drag.
 */
export const HiddenMidDrag: Story<BoardStoryArgs> = {
  name: "Hidden under a drag",
  play: hidingStopsADrag,
};
