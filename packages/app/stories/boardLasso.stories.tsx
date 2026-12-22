/**
 * @module
 * Selecting with the lasso (#169), run in both themes: a loop drawn round two of three stickies
 * selects exactly those two, a loop through a sticky's corner leaves it out, and Escape goes back
 * to Select. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { lassoTwoStickies } from "../../../storybook/harness/lassoPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Lasso",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Three stickies in a row; a loop round the first two, then one through the second's corner.
 */
export const LassoTwoStickies: Story<BoardStoryArgs> = {
  name: "Lasso two of three stickies",
  play: lassoTwoStickies,
};
