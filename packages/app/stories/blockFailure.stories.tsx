/**
 * @module
 * A block module that fails (#95, ADR-0122), run in both themes on the small board: the Budget
 * note's card throws, so the failed card stands in its place, naming the kind with Reload block,
 * while every other card still selects, drags and edits; once mended, Reload block draws the
 * note again. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  failedCardKeepsTheBoardWorking,
  FAILING_BLOCK,
} from "../../../storybook/harness/failurePlays.ts";

/**
 * The small board with one card made to fail.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Failure",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 1, contextUi: true, failingBlock: FAILING_BLOCK },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The failed card in place of the Budget note's, as the board shows it.
 */
export const OneFailingCard: Story<BoardStoryArgs> = {
  name: "One failing card",
};

/**
 * The board working around the failed card, and Reload block bringing the card back.
 */
export const BoardKeepsWorking: Story<BoardStoryArgs> = {
  name: "The rest of the board keeps working",
  play: failedCardKeepsTheBoardWorking,
};
