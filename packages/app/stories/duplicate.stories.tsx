/**
 * @module
 * Duplicating the selection (#192), in both themes: Ctrl+D on a frame copies it with its two
 * stickies and the connector between them; Alt and Right three times makes a row of four; Ctrl+D
 * after moving a copy goes as far again. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  altRightMakesARow,
  duplicateFrameWithContents,
  duplicateRepeatsTheOffset,
} from "../../../storybook/harness/duplicatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The copies board at 50%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Duplicate",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "copies", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Ctrl+D on the Plan frame.
 */
export const FrameWithContents: Story<BoardStoryArgs> = {
  name: "A frame with its stickies and connector",
  play: duplicateFrameWithContents,
};

/**
 * Alt and Right, three times.
 */
export const RowOfFour: Story<BoardStoryArgs> = {
  name: "Alt Right three times makes a row",
  play: altRightMakesARow,
};

/**
 * Ctrl+D, the copy moved 100 down, Ctrl+D.
 */
export const RepeatTheOffset: Story<BoardStoryArgs> = {
  name: "Again after moving the copy",
  play: duplicateRepeatsTheOffset,
};
