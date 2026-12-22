/**
 * @module
 * Folding a flow away (#550), run in both themes: Collapse flow on the right-click menu hides
 * the blocks only a flow from the block reaches, the block shows how many, and a press on that
 * count shows them again. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { foldAFlow } from "../../../storybook/harness/foldPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Fold",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Three stickies in a flow with a fourth leading to the last; the first folded and unfolded.
 */
export const FoldAFlow: Story<BoardStoryArgs> = {
  name: "Collapse a flow and expand it from its count",
  play: foldAFlow,
};
