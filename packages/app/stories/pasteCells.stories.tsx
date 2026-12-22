/**
 * @module
 * Spreadsheet cells and lines pasted as stickies (#194), in both themes, with a clipboard of the
 * story's own in place of the system's: six cells pasted as a grid of stickies, turned into one
 * note holding a Markdown table with Paste as text and back with Ctrl+Z, then five lines split
 * into five stickies. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { pasteCellsAsStickies } from "../../../storybook/harness/clipboardPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The copies board at 50%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/PasteCells",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "copies", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Cells as stickies, as text and back, then lines split into stickies.
 */
export const PasteCells: Story<BoardStoryArgs> = {
  name: "Cells as stickies, then lines split",
  play: pasteCellsAsStickies,
};
