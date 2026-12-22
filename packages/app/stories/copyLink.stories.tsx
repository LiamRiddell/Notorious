/**
 * @module
 * Copy link and Go to block (#225), in both themes: a block's link copied, kept by the harness in
 * place of the system clipboard, and followed back to the block from far away. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { copyLinkAndGoTo } from "../../../storybook/harness/blockLinkPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/CopyLink",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Copy a block's link, pan away, and follow it back.
 */
export const CopyLink: Story<BoardStoryArgs> = {
  name: "Copy a link and follow it",
  play: copyLinkAndGoTo,
};
