/**
 * @module
 * The context toolbar's show time and stillness (design 4.4.1, #1794), in both themes. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  toolbarShowsWithinTheBudget,
  toolbarStaysStillInASession,
} from "../../../storybook/harness/toolbarTimingPlays.ts";

/**
 * One block of each kind at 100% with the context toolbar drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Timing",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Twenty presses: the bar is drawn within 42 ms of the press at the median.
 */
export const ShowsWithinTheBudget: Story<BoardStoryArgs> = {
  name: "Shows within 42 ms of the press",
  play: toolbarShowsWithinTheBudget,
};

/**
 * Shift alone and a slow wheel pan: the bar never flickers.
 */
export const StaysStillInASession: Story<BoardStoryArgs> = {
  name: "Stays still through Shift and a slow pan",
  // Two captures of one build differed by 0.52%: the play pans in real time.
  tags: ["unsteady-picture"],
  play: toolbarStaysStillInASession,
};
