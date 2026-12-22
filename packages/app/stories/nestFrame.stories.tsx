/**
 * @module
 * Nesting a frame by dropping it (#144): frame "Small" dropped wholly inside frame "Loose" nests
 * in it, and moves with it; dragged half out, it leaves for the board. Every story runs in both
 * themes (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  frameDraggedOutLeaves,
  frameDroppedInsideNests,
} from "../../../storybook/harness/nestFramePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The frame contents board, with frame "Small" alone below the others.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/NestFrame",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frame-contents", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Dropped wholly inside a frame, a frame nests in it and moves with it.
 */
export const DropInside: Story<BoardStoryArgs> = {
  name: "Dropped inside",
  play: frameDroppedInsideNests,
};

/**
 * Dragged half out, a nested frame leaves for the board.
 */
export const DragOut: Story<BoardStoryArgs> = {
  name: "Dragged out",
  play: frameDraggedOutLeaves,
};
