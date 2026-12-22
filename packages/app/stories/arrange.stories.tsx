/**
 * @module
 * Arranging the stacking order (#187, #191), in both themes: three overlapping stickies, the
 * middle one brought to the front by Page Up and sent backward from the Arrange submenu, the
 * drawn order and the block a click takes checked each time; Page Up on the front one says it
 * is already there, and Ctrl+] steps the back one forward. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  arrangeByKeyAndMenu,
  arrangeNothingAndAStep,
} from "../../../storybook/harness/arrangePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The arrange board at 60%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Arrange",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "arrange", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Page Up on the middle sticky, then Arrange, Send backward, then Ctrl+Z.
 */
export const KeyAndMenu: Story<BoardStoryArgs> = {
  name: "Page Up, then Send backward from the menu",
  play: arrangeByKeyAndMenu,
};

/**
 * Page Up on the front sticky, then Ctrl+] on the back one.
 */
export const NothingAndAStep: Story<BoardStoryArgs> = {
  name: "Already at the front, then a step forward",
  play: arrangeNothingAndAStep,
};
