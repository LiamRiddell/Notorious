/**
 * @module
 * The chat's highlight on the board (agent chat step 3, section 5.27), in both themes: one block
 * ringed in `assistant-soft` at `selection-halo-width`, 200 blocks ringed one by one, 10,000 blocks
 * drawn as one outline of their bounds with no React draw, ids the board does not have, and
 * reduced motion. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { MAX_GENERATED_BLOCKS } from "../../../storybook/harness/fixtures/baseBoards.ts";
import {
  haloAtOnceUnderReducedMotion,
  manyBlocksOneOutline,
  missingIdsDrawNothing,
  oneBlockOneHalo,
  twoHundredBlocksHaloEach,
} from "../../../storybook/harness/haloPlays.ts";
import { haloHoldsItsWidth } from "../../../storybook/harness/overlayHeldPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Highlight",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "generated", count: 400, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * One block: one halo outside its edge.
 */
export const OneBlock: Story<BoardStoryArgs> = {
  name: "One block",
  args: { count: 12, zoom: 1 },
  play: oneBlockOneHalo,
};

/**
 * 200 blocks: a halo each.
 */
export const TwoHundredBlocks: Story<BoardStoryArgs> = {
  name: "200 blocks, a halo each",
  play: twoHundredBlocksHaloEach,
};

/**
 * 10,000 blocks: one outline of their bounds.
 */
export const TenThousandBlocks: Story<BoardStoryArgs> = {
  name: "10,000 blocks, one outline",
  args: { count: MAX_GENERATED_BLOCKS, zoom: 0 },
  play: manyBlocksOneOutline,
};

/**
 * Ids the board does not have draw nothing.
 */
export const IdsThatAreGone: Story<BoardStoryArgs> = {
  name: "Ids that are not blocks",
  args: { count: 12, zoom: 1 },
  play: missingIdsDrawNothing,
};

/**
 * Reduced motion: the halo is whole in the first frame.
 */
export const ReducedMotion: Story<BoardStoryArgs> = {
  name: "Reduced motion",
  args: { count: 12, zoom: 1 },
  play: haloAtOnceUnderReducedMotion,
};

/**
 * The halo is the same width on screen at 25, 34, 36, 100 and 400 percent, read from the pixels the
 * scene's overlay draws (#3615).
 */
export const HaloHoldsItsWidth: Story<BoardStoryArgs> = {
  name: "The halo holds its width at five zooms",
  args: { count: 12, zoom: 1 },
  play: haloHoldsItsWidth,
};
