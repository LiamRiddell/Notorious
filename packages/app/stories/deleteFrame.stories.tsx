/**
 * @module
 * Deleting frames (#142): Delete takes a frame with its three stickies and the connectors
 * touching them, and Undo brings them all back; a sticky locked inside a deleted frame stays
 * where it was; Ctrl+Backspace removes the frame alone, keeping its stickies where they were.
 * Every story runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  deleteFrameKeepsLocked,
  deleteFrameWithContents,
  unwrapFrameKeepsContents,
} from "../../../storybook/harness/deleteFramePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Frame "Sprint" with three stickies and two connectors, and frame "Review" with a sticky locked
 * inside it, with the menus drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/DeleteFrame",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frame-contents", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Delete takes the frame and everything inside it; Undo brings it all back.
 */
export const WithContents: Story<BoardStoryArgs> = {
  name: "With its contents",
  // Two captures of one build differed: its last picture depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  play: deleteFrameWithContents,
};

/**
 * A sticky locked inside the frame stays where it was.
 */
export const KeepsLocked: Story<BoardStoryArgs> = {
  name: "Keeps a locked sticky",
  play: deleteFrameKeepsLocked,
};

/**
 * Ctrl+Backspace removes the frame and keeps its stickies.
 */
export const KeepContents: Story<BoardStoryArgs> = {
  name: "Remove frame, keep contents",
  play: unwrapFrameKeepsContents,
};
