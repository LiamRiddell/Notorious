/**
 * @module
 * Equal spacing guides (#986, ADR-0235), in both themes: a sticky dragged between two others snaps
 * midway and both gaps are marked with their size. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { equalGapsWhileDragging } from "../../../storybook/harness/spacingPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stories' title and full-screen layout, on the spacing board at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Spacing",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "spacing", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky dragged a little past midway between two others snaps midway, its gaps marked.
 */
export const EqualGaps: Story<BoardStoryArgs> = {
  name: "Equal gaps",
  play: equalGapsWhileDragging,
};
