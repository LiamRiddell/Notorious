/**
 * @module
 * Removing overlaps from the context toolbar's Align menu (#554), run in both themes: a sticky
 * moved half onto another is moved clear of it in one change, and a sticky that overlapped
 * nothing stays. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { removeOverlaps } from "../../../storybook/harness/overlapPlays.ts";

/**
 * The sticky colors board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Remove overlaps",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky half over another, moved apart.
 */
export const RemoveOverlaps: Story<BoardStoryArgs> = {
  name: "Move apart a sticky over another",
  play: removeOverlaps,
};
