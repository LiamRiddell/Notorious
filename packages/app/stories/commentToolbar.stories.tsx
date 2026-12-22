/**
 * @module
 * The context toolbar's Add comment button (#208, ADR-0192), in both themes: one sticky's bar
 * has it after Add reaction and a press comments on that sticky; a locked sticky keeps it. Every
 * story runs in the light and the dark theme (storybook/scripts/interactionTests.ts). Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  addCommentFromTheToolbar,
  addCommentOnALockedSticky,
} from "../../../storybook/harness/commentToolbarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board with the context toolbar and the menus drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Comment button",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1, contextUi: true },
};

export default meta;

/**
 * The toolbar's Add comment button comments on the selected sticky.
 */
export const FromTheToolbar: Story<BoardStoryArgs> = {
  name: "Add comment from the toolbar",
  play: addCommentFromTheToolbar,
};

/**
 * A locked sticky's bar keeps Add comment.
 */
export const OnALockedSticky: Story<BoardStoryArgs> = {
  name: "A locked sticky keeps Add comment",
  play: addCommentOnALockedSticky,
};
