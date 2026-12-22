/**
 * @module
 * Swept borders (#558, ADR-0250), run in both themes on the swept borders board: a note with a
 * still gradient border, one with a turning turbo border, one in its own color on a fill, a
 * plain note and a shape that takes no sweep; at 100% each card's border is read back from the
 * page. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { sweptBordersAreDrawn } from "../../../storybook/harness/sweptBorderPlays.ts";

/**
 * The swept borders board.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/SweptBorders",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "swept-borders", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every swept border beside a plain note and a shape, as the board shows them at 60%.
 */
export const SweptAndPlain: Story<BoardStoryArgs> = {
  name: "Swept and plain borders",
};

/**
 * The cards at 100%: the sweep behind a transparent border, still for gradient and turning for
 * turbo, none on the plain note or the shape.
 */
export const DrawnOnTheCards: Story<BoardStoryArgs> = {
  name: "Drawn on the cards",
  play: sweptBordersAreDrawn,
};
