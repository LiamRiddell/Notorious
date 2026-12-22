/**
 * @module
 * The board's minimap (#141), run in both themes: every block drawn into its own canvas, frames
 * as outlines under the cards, the view as a ring that follows the camera; an empty board shows
 * only the view; 10,000 and 100,000 blocks are drawn whole and moved over, their frames' cost
 * read by the budget probe. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  minimapEmptyBoard,
  minimapFollowsCamera,
  minimapHundredThousand,
  minimapTenThousand,
} from "../../../storybook/harness/minimapPlays.ts";
import { MinimapStory, type MinimapStoryArgs } from "../../../storybook/harness/minimapStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The minimap of a board of twelve blocks.
 */
const meta: StoryMeta<MinimapStoryArgs> = {
  title: "Board/Minimap",
  render: (args) => <MinimapStory {...args} />,
  args: { blocks: 12 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Twelve blocks: three frames, each with a sticky, a note and a shape.
 */
export const Twelve: Story<MinimapStoryArgs> = {
  name: "12 blocks",
  play: minimapFollowsCamera,
};

/**
 * An empty board: only the view.
 */
export const Empty: Story<MinimapStoryArgs> = {
  name: "Empty board",
  args: { blocks: 0 },
  play: minimapEmptyBoard,
};

/**
 * 10,000 blocks, every one drawn.
 */
export const TenThousand: Story<MinimapStoryArgs> = {
  name: "10,000 blocks",
  args: { blocks: 10_000 },
  play: minimapTenThousand,
};

/**
 * 100,000 blocks, drawn a slice at a time between frames.
 */
export const HundredThousand: Story<MinimapStoryArgs> = {
  name: "100,000 blocks",
  args: { blocks: 100_000 },
  play: minimapHundredThousand,
};
