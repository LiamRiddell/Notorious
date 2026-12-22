/**
 * @module
 * The sticky's corner stories (#112, ADR-0086): each of its four corners scales it with its
 * shape kept and its fitted text larger, in both themes.
 */
import { eachCornerScalesTheSticky } from "../../../storybook/harness/stickyFitPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The fitted text stickies at 40%, with room to grow.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Sticky/Resize",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "fitted-text", count: 0, zoom: 0.4 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Each corner dragged outwards: the sticky keeps its shape and its text grows.
 */
export const Corners: Story<BoardStoryArgs> = {
  name: "Each corner keeps its shape",
  play: () => eachCornerScalesTheSticky("sticky-10"),
};
