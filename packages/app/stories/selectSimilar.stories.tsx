/**
 * @module
 * Select similar (#61, ADR-0217), in both themes: no right-click menu places it (ADR-0417 rule N1),
 * so the command runs on a sticky in a frame and it selects the frame's stickies (the palette's
 * way to it is the stamps story's). Every story runs in the light and the dark theme
 * (storybook/scripts/interactionTests.ts). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { selectSimilarStickiesByCommand } from "../../../storybook/harness/similarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two frames, the first holding three stickies, with the menus drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Selection/SameKind",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", zoom: 0.8, contextUi: true },
};

export default meta;

/**
 * Select similar by kind and color, as the command runs by default, and by kind alone; the menu
 * has no row for it.
 */
export const AllStickies: Story<BoardStoryArgs> = {
  name: "Select similar by command, no menu row",
  play: selectSimilarStickiesByCommand,
};
