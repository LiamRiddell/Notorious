/**
 * @module
 * The context toolbar comes in beside the block just pressed and takes no press meant for it, and
 * one pinned over the selection stands still while its place is the same (#4431), in both themes.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  aPinnedBarStandsStill,
  aSecondPressReachesTheSticky,
} from "../../../storybook/harness/toolbarPressPlays.ts";

/**
 * One sticky at 100% in a new window: the rail, the context toolbar and the one-time wheel banner.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Press",
  render: (args) => <BoardStory {...args} />,
  args: {
    fixture: "single",
    kind: "sticky",
    count: 0,
    zoom: 1,
    contextUi: true,
    rail: true,
    wheelBanner: true,
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky under the banner pressed twice: the bar is placed once, below it, and the second press
 * opens the sticky.
 */
export const ASecondPressReachesTheSticky: Story<BoardStoryArgs> = {
  name: "A second press reaches the sticky",
  play: aSecondPressReachesTheSticky,
};

/**
 * More stickies selected than the window shows, one taken away and put back with Shift: the bar
 * pinned over them stands still.
 */
export const PinnedItStandsStill: Story<BoardStoryArgs> = {
  name: "Pinned, it stands still",
  args: { fixture: "generated", stickies: true, count: 60, wheelBanner: false },
  play: aPinnedBarStandsStill,
};
