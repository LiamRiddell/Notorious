/**
 * @module
 * The cursor as the reference whiteboard audit asks (#21, docs/features/canvas-interactions.md,
 * Cursor feedback), on the real board in both themes (#1377): the select tool's cursors over the
 * board, a card, a handle and a dot and through a drag and a resize, and each tool's own. Story
 * files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { selectToolCursors, toolCursors } from "../../../storybook/harness/cursorPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Cursors",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The select tool's cursors over what is under the pointer and through each gesture.
 */
export const SelectTool: Story<BoardStoryArgs> = {
  name: "The select tool's cursors",
  play: selectToolCursors,
};

/**
 * The line, sticky and hand tools' cursors, and Space held.
 */
export const Tools: Story<BoardStoryArgs> = {
  name: "Each tool's cursor",
  play: toolCursors,
};
