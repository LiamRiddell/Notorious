/**
 * @module
 * The flat tiles standing in for blocks still waiting to load (#160, ADR-0265), run in both
 * themes: a whole board waiting, and only its far half waiting while the near half has loaded.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  WaitingTilesStory,
  type WaitingTilesStoryArgs,
} from "../../../storybook/harness/waitingTilesStory.tsx";
import {
  everyWaitingBlockHasATile,
  onlyTheFarHalfWaits,
} from "../../../storybook/harness/waitingTilesPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The tiles on a stand-in screen.
 */
const meta: StoryMeta<WaitingTilesStoryArgs> = {
  title: "Board/Waiting tiles",
  render: (args) => <WaitingTilesStory {...args} />,
  args: { mode: "all" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A board whose blocks all wait: a tile for each, frames faint under the cards.
 */
export const AllWaiting: Story<WaitingTilesStoryArgs> = {
  name: "Every block waiting",
  play: everyWaitingBlockHasATile,
};

/**
 * The near half has loaded: tiles only where blocks still wait.
 */
export const FarHalf: Story<WaitingTilesStoryArgs> = {
  name: "Far half waiting",
  args: { mode: "far-half" },
  play: onlyTheFarHalfWaits,
};
