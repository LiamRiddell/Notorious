/**
 * @module
 * The board's Loading pill (#160, ADR-0253), run in both themes: the blocks loaded out of the
 * total, nothing at all while a load is quick, and the failure with Retry. Story files import only
 * the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  LoadingPillStory,
  type LoadingPillStoryArgs,
} from "../../../storybook/harness/loadingPillStory.tsx";
import {
  failureOffersRetry,
  idleDrawsNothing,
  pillCountsBlocks,
} from "../../../storybook/harness/loadingPillPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The pill over a stand-in canvas.
 */
const meta: StoryMeta<LoadingPillStoryArgs> = {
  title: "Board/Loading pill",
  render: (args) => <LoadingPillStory {...args} />,
  args: { view: { phase: "loading", loaded: 4_200, total: 10_000 } },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * 4,200 of 10,000 blocks loaded.
 */
export const Loading: Story<LoadingPillStoryArgs> = {
  name: "Loading",
  play: pillCountsBlocks,
};

/**
 * A load that ended in under 300 ms: no pill.
 */
export const Quick: Story<LoadingPillStoryArgs> = {
  name: "Quick load, no pill",
  args: { view: { phase: "idle" } },
  play: idleDrawsNothing,
};

/**
 * A load that failed, with Retry.
 */
export const Failed: Story<LoadingPillStoryArgs> = {
  name: "Could not be opened",
  args: { view: { phase: "failed", message: "The vault folder was moved." } },
  play: failureOffersRetry,
};
