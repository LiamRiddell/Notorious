/**
 * @module
 * Tool lock on the board (#175), run in both themes: a double click on the sticky's rail slot
 * locks the tool, two clicks on the board add two stickies with the tool kept, and Escape ends the
 * edit and then the lock. The lock dot on its own is in `Board/ToolRail`.
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { lockedStickyPlacesTwo } from "../../../storybook/harness/toolLockPlays.ts";

/**
 * A board with one block of each kind and the rail.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Tool lock",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", zoom: 1, rail: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The sticky tool locked by a double click on its slot places two stickies and stays.
 */
export const LockedSticky: Story<BoardStoryArgs> = {
  name: "Locked sticky places two",
  play: lockedStickyPlacesTwo,
};
