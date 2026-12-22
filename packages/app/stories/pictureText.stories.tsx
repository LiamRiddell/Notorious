/**
 * @module
 * A sticky's and a shape's text in a picture of the board where and in the color their cards show
 * it (#1419), in both themes: the default sticky reading "Call the plumber today", the rectangle
 * reading "Budget" and a pink sticky reading "Ship", copied as a PNG and compared line by line
 * with their cards. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { pictureTextMatchesCards } from "../../../storybook/harness/pictureTextPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The picture text board at 100%, its cards drawn by the kit.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Picture text",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "picture-text", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Each line of the sticky's and the shape's text lands where its card puts it, in its card's ink.
 */
export const LinesAsOnTheirCards: Story<BoardStoryArgs> = {
  name: "Lines as on their cards",
  play: pictureTextMatchesCards,
};
