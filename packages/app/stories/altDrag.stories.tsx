/**
 * @module
 * Dragging out a copy with Alt (#192), in both themes: the original stays and the copy lands at
 * the drop, one Ctrl+Z taking it back; Alt let go mid-drag is a move again. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  altDragDropsACopy,
  altLetGoMidDragMoves,
} from "../../../storybook/harness/duplicatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The copies board at 50%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/AltDrag",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "copies", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Alt held through the drag: two stickies, one undo back to one.
 */
export const DropsACopy: Story<BoardStoryArgs> = {
  name: "Alt drag drops a copy",
  play: altDragDropsACopy,
};

/**
 * Alt let go halfway: one sticky, moved.
 */
export const LetGoMidDrag: Story<BoardStoryArgs> = {
  name: "Alt let go mid-drag moves",
  play: altLetGoMidDragMoves,
};
