/**
 * @module
 * The context toolbar glides to the next selection and jumps under reduced motion (design 4.4.1,
 * #1707), in both themes. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  toolbarGlidesToTheNextBlock,
  toolbarJumpsUnderReducedMotion,
} from "../../../storybook/harness/toolbarGlidePlays.ts";

/**
 * One block of each kind at 100% with the context toolbar drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Glide",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Another block selected while the bar shows: it glides there.
 */
export const GlidesToTheNextBlock: Story<BoardStoryArgs> = {
  name: "Glides to the next block",
  play: toolbarGlidesToTheNextBlock,
};

/**
 * With less motion asked for, the bar jumps and no glide runs.
 */
export const JumpsUnderReducedMotion: Story<BoardStoryArgs> = {
  name: "Jumps under reduced motion",
  play: toolbarJumpsUnderReducedMotion,
};
