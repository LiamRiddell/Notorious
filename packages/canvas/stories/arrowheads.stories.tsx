/**
 * @module
 * Every arrowhead the reference whiteboard offers on a line (#90, ADR-0100), on the real board in
 * both themes: a row a cap at both ends, a column a width (1, 4 and 12), and a line whose start cap
 * is set to Many from the toolbar's grid. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { arrowheadsSheet } from "../../../storybook/harness/connectorToolbarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The arrowheads sheet, fitted, with the context toolbar drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Arrowheads",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "arrowheads", count: 0, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every cap at three widths, then Many on a start from the toolbar.
 */
export const EveryArrowhead: Story<BoardStoryArgs> = {
  name: "Every arrowhead",
  play: () => arrowheadsSheet(),
};
