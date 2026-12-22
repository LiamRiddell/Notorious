/**
 * @module
 * Framing the selection (#74): three stickies selected and Create frame picked from the
 * right-click menu, or F pressed, put a frame 40 units around them with the three inside it,
 * selected with its name open; typing names it. Every story runs in both themes
 * (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  createFrameFromTheMenu,
  createFrameWithF,
} from "../../../storybook/harness/createFramePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stickies of every color, three plain ones on the third row, with the menus drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/CreateFrame",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Create frame in the selection's right-click menu.
 */
export const FromTheMenu: Story<BoardStoryArgs> = {
  name: "From the menu",
  play: createFrameFromTheMenu,
};

/**
 * F with the selection.
 */
export const WithF: Story<BoardStoryArgs> = {
  name: "With F",
  play: createFrameWithF,
};
