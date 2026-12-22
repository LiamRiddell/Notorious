/**
 * @module
 * The Align menu's Match size the MVP holds back (ADR-0421), run in both themes: two stickies
 * selected show Align, whose menu has the aligning rows and no Match width, Match height or Match
 * size. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { alignMatchSizeHeld } from "../../../storybook/harness/alignPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { HeldFeatures } from "./heldFeatures.tsx";

/**
 * The sticky colors board with the context toolbar, drawn with every held feature held back.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Align Match size, held back",
  render: (args) => (
    <HeldFeatures publicBuild>
      <BoardStory {...args} />
    </HeldFeatures>
  ),
  args: { fixture: "colored", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The Align menu without the Match size rows.
 */
export const MatchSizeHeld: Story<BoardStoryArgs> = {
  name: "Match size held back",
  play: alignMatchSizeHeld,
};
