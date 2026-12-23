/**
 * @module
 * Board link cards of boards that hold stickies of different colors (#4118), in both themes: each
 * tile of the card's picture is the color of its sticky, as the board draws it, and a summary an
 * older core kept, with no colors, draws as it always did. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardLinkStickyStory } from "../../../storybook/harness/boardLinkStickyStory.tsx";
import {
  olderSummariesStayAmber,
  stickyTilesKeepTheirColors,
} from "../../../storybook/harness/boardLinkStickyPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The cards over a stand-in canvas.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Blocks/Board link stickies",
  render: () => <BoardLinkStickyStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Yellow, blue, pink and green stickies are four colors on the card, each the color the board
 * draws it in, and the board whose summary an older core kept draws its stickies in the one amber
 * tone as it did.
 */
export const StickyColors: Story<Record<string, never>> = {
  name: "Sticky colors",
  play: async () => {
    await stickyTilesKeepTheirColors();
    await olderSummariesStayAmber();
  },
};
