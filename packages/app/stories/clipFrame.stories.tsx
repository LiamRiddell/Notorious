/**
 * @module
 * Frames clipping their contents (#134): frame "Clipped" cuts off the sticky hanging over its
 * edge, which neither a click nor a marquee takes there, and frame "Loose" lets its sticky hang
 * over until Clip content cuts it off. Every story runs in both themes
 * (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  clipContentToggle,
  clippedPartTakesNothing,
} from "../../../storybook/harness/clipFramePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The frame contents board, with frames "Clipped" and "Loose" and the toolbar drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ClipFrame",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frame-contents", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The part cut off takes no click and no marquee; the part inside does.
 */
export const ClippedPart: Story<BoardStoryArgs> = {
  name: "The part cut off",
  play: clippedPartTakesNothing,
};

/**
 * Clip content on and off from the frame's toolbar.
 */
export const ClipContent: Story<BoardStoryArgs> = {
  name: "Clip content",
  play: clipContentToggle,
};
