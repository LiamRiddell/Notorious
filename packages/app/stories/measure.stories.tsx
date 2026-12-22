/**
 * @module
 * Alt measures distances (#164, ADR-0219), in both themes: with a sticky selected, Alt over
 * another shows the gap, over the frame the four distances to its edges, and Alt let go nothing.
 * Every story runs in the light and the dark theme (storybook/scripts/interactionTests.ts).
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { altMeasuresDistances } from "../../../storybook/harness/measurePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two frames, the first holding three stickies.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Selection/Measure",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", zoom: 0.8 },
};

export default meta;

/**
 * Alt over a sticky and over the frame.
 */
export const AltHover: Story<BoardStoryArgs> = {
  name: "Alt measures to a sticky and to the frame",
  play: altMeasuresDistances,
};
