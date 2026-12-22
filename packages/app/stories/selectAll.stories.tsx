/**
 * @module
 * Select all and Select inverse (#66, ADR-0217), in both themes: Ctrl+A on a sticky inside a
 * frame takes the frame's blocks, then the whole board; Ctrl+Shift+A takes the frame's other
 * blocks. Every story runs in the light and the dark theme (storybook/scripts/interactionTests.ts).
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { selectAllInAFrame, selectInverse } from "../../../storybook/harness/selectAllPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two frames, the first holding three stickies.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Selection/SelectAll",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", zoom: 0.8 },
};

export default meta;

/**
 * Ctrl+A in a frame, then on the board.
 */
export const InAFrame: Story<BoardStoryArgs> = {
  name: "Select all in a frame, then the board",
  play: selectAllInAFrame,
};

/**
 * Ctrl+Shift+A selects the inverse.
 */
export const Inverse: Story<BoardStoryArgs> = {
  name: "Select inverse",
  play: selectInverse,
};
