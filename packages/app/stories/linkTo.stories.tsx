/**
 * @module
 * Link to (#226), in both themes: a sticky linked to a note through the field above the
 * selection, followed there, and a web link asked about once before it opens. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { linkAndFollow } from "../../../storybook/harness/linkToPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/LinkTo",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Link a block to another and follow it, refuse a script address, and ask once for a web site.
 */
export const LinkAndFollow: Story<BoardStoryArgs> = {
  name: "Link and follow",
  play: linkAndFollow,
};
