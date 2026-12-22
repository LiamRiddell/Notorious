/**
 * @module
 * Connectors stacked between the cards (#187, ADR-0125), in both themes: a line joining two
 * stickies runs under a third sticky stacked above it. The kit's cards draw it between them at
 * 60%, the scene draws it among its own cards at 25%, and sending the covering sticky to the back
 * puts the line over the cards again. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  lineBetweenTheCards,
  lineBetweenTheSprites,
} from "../../../storybook/harness/buriedLinePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The buried line board at 60%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Buried line",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "buried-line", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The kit's cards draw the line between the stickies; Page Down frees it, Ctrl+Z covers it again.
 */
export const BetweenTheCards: Story<BoardStoryArgs> = {
  name: "Under the sticky over it, at 60%",
  play: lineBetweenTheCards,
};

/**
 * The scene draws the line among its own cards at 25%.
 */
export const BetweenTheSprites: Story<BoardStoryArgs> = {
  name: "Under the sticky over it, at 25%",
  play: lineBetweenTheSprites,
};
