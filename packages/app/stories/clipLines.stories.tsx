/**
 * @module
 * Lines through clipping frames (#1102): a line is cut at the edge of the frame that clips the
 * block it ends on, so the part cut away is neither drawn nor taken by a click, and a line between
 * two frames shows a stretch in each. Every story runs in both themes
 * (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { linesAreCutAtTheEdge } from "../../../storybook/harness/clipLinesPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The clip lines board: two clipping frames, a sticky hanging half out of one, and three lines.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ClipLines",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "clip-lines", count: 0, zoom: 0.8 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Lines cut at the frames' edges.
 */
export const CutAtTheEdge: Story<BoardStoryArgs> = {
  name: "Cut at the edge",
  play: linesAreCutAtTheEdge,
};
